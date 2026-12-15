import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  getSeatedLegStyle,
  hasSeatedLegRig,
  solveSeatedLegs,
  ANKLE_BEHIND_RING,
  ANKLE_OVER_RING,
  FOOT_RING_Y,
  getFootRingFrontZ,
  type SeatedLegContext,
} from '@/components/three/avatarLegs'

// Players round 2: seated legs on the realistic (Biped) rig. Its thigh and calf bones run along
// their own local X, which is why the old "rotate about x" seat offsets twisted the shins out
// sideways. The solver aims the legs by direction: feet on the bar stool's brass foot ring.

function bone(name: string, parent: THREE.Object3D, pos: [number, number, number], rot: [number, number, number] = [0, 0, 0]) {
  const b = new THREE.Bone()
  b.name = name
  b.position.set(...pos)
  b.rotation.set(...rot)
  parent.add(b)
  return b
}

/** A standing Biped-style leg pair: thighs and shins point straight down, feet forward. */
function makeRig(chairZ = -0.1) {
  const root = new THREE.Group()
  const chair = new THREE.Group()
  chair.position.z = chairZ
  root.add(chair)
  const body = new THREE.Group()
  root.add(body)
  const hips = bone('Hips', body, [0, 0.01, -0.15])
  const bones = new Map<string, THREE.Bone>([['Hips', hips]])
  for (const [side, x] of [['R', 0.19], ['L', -0.19]] as const) {
    // Local X down the leg (Rz -90 deg), the knee hinge about local Z.
    const thigh = bone(`UpperLeg${side}`, hips, [x, 0, 0], [0, 0, -Math.PI / 2])
    const calf = bone(`LowerLeg${side}`, thigh, [0.97, 0, 0])
    // The foot's local X points forward (-Z in seat space).
    const foot = bone(`Bip01_${side}_Foot`, calf, [1.0, 0, 0], [0, Math.PI / 2, 0])
    const toe = bone(`Bip01_${side}_Toe0`, foot, [0.3, 0, 0])
    bones.set(`UpperLeg${side}`, thigh).set(`LowerLeg${side}`, calf).set(`Bip01_${side}_Foot`, foot).set(`Bip01_${side}_Toe0`, toe)
  }
  root.updateMatrixWorld(true)
  const ctx: SeatedLegContext = {
    root,
    chair,
    bones,
    applyOffset: (b, x, y, z) => {
      if (!b) return
      b.rotation.x += x
      b.rotation.y += y
      b.rotation.z += z
    },
  }
  return { root, chair, bones, ctx }
}

const at = (root: THREE.Object3D, b: THREE.Object3D) => {
  root.updateMatrixWorld(true)
  return root.worldToLocal(b.getWorldPosition(new THREE.Vector3()))
}

describe('seated legs (avatarLegs)', () => {
  it('recognises the Biped leg rig only', () => {
    expect(hasSeatedLegRig(makeRig().bones)).toBe(true)
    expect(hasSeatedLegRig(new Map([['UpperLegR', new THREE.Bone()]]))).toBe(false)
  })

  it('rests each foot on the front of the stool foot ring, knees forward, nothing sideways', () => {
    for (const seed of [0.05, 0.37, 0.62, 0.91]) {
      const { root, bones, ctx } = makeRig()
      const style = getSeatedLegStyle(seed)
      solveSeatedLegs(ctx, style, 1)
      ;(['R', 'L'] as const).forEach((side, i) => {
        const hip = at(root, bones.get(`UpperLeg${side}`)!)
        const knee = at(root, bones.get(`LowerLeg${side}`)!)
        const ankle = at(root, bones.get(`Bip01_${side}_Foot`)!)
        const ball = at(root, bones.get(`Bip01_${side}_Toe0`)!)
        // (The chair group sits at z -0.1 in this rig.)
        expect(Math.abs(ankle.y - (FOOT_RING_Y + 0.022 + ANKLE_OVER_RING + style.lift[i]!)), `${seed} ${side} ankle y`).toBeLessThan(0.02)
        expect(Math.abs(ankle.z - (-0.1 + getFootRingFrontZ(ankle.x) + ANKLE_BEHIND_RING - style.ahead[i]!)), `${seed} ${side} ankle z`).toBeLessThan(0.02)
        // Thigh forward and sloped down a little (under the table apron), not hanging straight down.
        expect(knee.z).toBeLessThan(hip.z - 0.6)
        expect(knee.y).toBeLessThan(hip.y - 0.17)
        expect(knee.y).toBeGreaterThan(hip.y - 0.6)
        const thigh = knee.clone().sub(hip)
        const shin = ankle.clone().sub(knee)
        const kneeAngle = Math.acos(thigh.dot(shin) / (thigh.length() * shin.length()))
        // A real knee bend: the shin turns 60 to 120 degrees off the thigh's line (heels hooked back on the ring).
        expect(kneeAngle).toBeGreaterThan(1.05)
        expect(kneeAngle).toBeLessThan(2.1)
        // Shin goes down, and back toward the bar.
        expect(shin.y).toBeLessThan(-0.5)
        expect(shin.z).toBeGreaterThan(0)
        // Never folded out to the side.
        expect(Math.abs(knee.x - hip.x)).toBeLessThan(0.2)
        expect(Math.abs(ankle.x - hip.x)).toBeLessThan(0.15)
        // Toes point forward and a little down (not up, not sideways).
        const toeDir = ball.clone().sub(ankle).normalize()
        expect(toeDir.z).toBeLessThan(-0.7)
        expect(toeDir.y).toBeLessThan(0)
        // Bone lengths are kept.
        expect(thigh.length()).toBeCloseTo(0.97, 3)
        expect(shin.length()).toBeCloseTo(1.0, 3)
      })
    }
  })

  it('does nothing at weight 0 and blends part way at 0.5', () => {
    const a = makeRig()
    const before = at(a.root, a.bones.get('Bip01_R_Foot')!)
    solveSeatedLegs(a.ctx, getSeatedLegStyle(0.3), 0)
    expect(at(a.root, a.bones.get('Bip01_R_Foot')!).distanceTo(before)).toBeLessThan(1e-6)
    const full = makeRig()
    solveSeatedLegs(full.ctx, getSeatedLegStyle(0.3), 1)
    const half = makeRig()
    solveSeatedLegs(half.ctx, getSeatedLegStyle(0.3), 0.5)
    const kneeFull = at(full.root, full.bones.get('LowerLegR')!)
    const kneeHalf = at(half.root, half.bones.get('LowerLegR')!)
    const kneeRest = at(makeRig().root, makeRig().bones.get('LowerLegR')!)
    expect(kneeHalf.z).toBeLessThan(kneeRest.z)
    expect(kneeHalf.z).toBeGreaterThan(kneeFull.z)
  })

  it('varies the feet per seat (one higher, one further forward)', () => {
    const a = getSeatedLegStyle(0.2)
    const b = getSeatedLegStyle(0.7)
    expect(a.lift[0] === 0 || a.lift[1] === 0).toBe(true)
    expect(Math.max(...a.lift)).toBeGreaterThan(0.04)
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b))
  })
})
