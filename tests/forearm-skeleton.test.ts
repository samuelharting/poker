import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { ForearmSkeleton, FOREARM_HELPERS } from '@/components/three/forearmSkeleton'
import { ArmSeat, loadArmRigs, PEOPLE } from './helpers/armRig'
import { clearDev, DEV } from './helpers/armMoves'

beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', {
    createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }),
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  await loadArmRigs()
}, 120_000)

function bodyOf(sim: ArmSeat) {
  let body: THREE.SkinnedMesh | null = null
  sim.asset.model.traverse(object => { if ((object as THREE.SkinnedMesh).isSkinnedMesh && /^body/i.test(object.name)) body = object as THREE.SkinnedMesh })
  return body as unknown as THREE.SkinnedMesh
}

/** How thick the sleeve is just past the elbow, against how it was made (1: as made). */
function sleeve(sim: ArmSeat, side: 'R' | 'L') {
  const mesh = bodyOf(sim)
  const { skeleton, geometry } = mesh
  mesh.updateMatrixWorld(true)
  skeleton.update()
  const joint = (name: string) => new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)]!.clone().invert())
  const made: [THREE.Vector3, THREE.Vector3] = [joint(`LowerArm${side}`), joint(`Wrist${side}`)]
  const now = [`LowerArm${side}`, `Wrist${side}`].map(name => sim.bone(name).getWorldPosition(new THREE.Vector3())) as [THREE.Vector3, THREE.Vector3]
  const scale = now[0].distanceTo(now[1]) / made[0].distanceTo(made[1])
  const own = new Set([`LowerArm${side}`, `Elbow${side}`, `Fore${side}`].map(name => skeleton.bones.findIndex(bone => bone.name === name)))
  const index = geometry.getAttribute('skinIndex')
  const weight = geometry.getAttribute('skinWeight')
  const off = (p: THREE.Vector3, [a, b]: [THREE.Vector3, THREE.Vector3]) => {
    const along = b.clone().sub(a)
    const u = p.clone().sub(a).dot(along) / along.lengthSq()
    return [u, p.distanceTo(a.clone().addScaledVector(along, u))] as const
  }
  // In rings down the arm: the thinnest one tells.
  const rings = Array.from({ length: 5 }, () => [0, 0] as [number, number])
  const v = new THREE.Vector3()
  for (let i = 0; i < index.count; i += 1) {
    let share = 0
    for (let k = 0; k < 4; k += 1) if (own.has(index.getComponent(i, k))) share += weight.getComponent(i, k)
    if (share < 0.2) continue
    const [u, thick] = off(v.fromBufferAttribute(geometry.getAttribute('position'), i), made)
    if (u < -0.05 || u >= 0.7) continue
    const ring = rings[Math.floor((u + 0.05) / 0.15)]!
    ring[0] += thick
    ring[1] += off(mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld), now)[1] / scale
  }
  return Math.min(...rings.filter(ring => ring[0] > 0).map(ring => ring[1] / ring[0]))
}

describe('forearms', { timeout: 60_000 }, () => {
  it('a sleeve keeps its width past the elbow with the palm turned down on the rail or the cards', () => {
    for (const person of PEOPLE) for (const rest of [0, 1, 3]) {
      clearDev()
      DEV.__cardRest = rest
      const sim = new ArmSeat(person, 4)
      for (let i = 0; i < 200; i += 1) sim.step()
      for (const side of ['R', 'L'] as const) expect.soft(sleeve(sim, side), `${person} ${side} rest ${rest}`).toBeGreaterThan(0.75)
    }
  })

  it('the helpers never jump, and every copy of a player has its own', () => {
    clearDev()
    const a = new ArmSeat('male-adult-12', 4)
    const b = new ArmSeat('male-adult-12', 2)
    const skeleton = bodyOf(a).skeleton
    expect(skeleton).toBeInstanceOf(ForearmSkeleton)
    for (const name of FOREARM_HELPERS) expect(skeleton.bones.find(bone => bone.name === name)).not.toBe(bodyOf(b).skeleton.bones.find(bone => bone.name === name))
    const helpers = FOREARM_HELPERS.map(name => skeleton.bones.find(bone => bone.name === name)!)
    let last: THREE.Quaternion[] | null = null
    for (let i = 0; i < 500; i += 1) {
      const t = i / 60
      a.step(t > 1 && t < 3.4 ? { cue: 'all_in', cueActive: t < 2, cueElapsedMs: (t - 1) * 1000, actionKey: 'x1' } : t > 4 && t < 6 ? { peeking: true } : {})
      skeleton.update()
      const now = helpers.map(helper => helper.quaternion.clone())
      if (last && i > 5) now.forEach((q, k) => expect(q.angleTo(last![k]!), `${helpers[k]!.name} at ${t.toFixed(2)}`).toBeLessThan(0.45))
      last = now
    }
  })
})
