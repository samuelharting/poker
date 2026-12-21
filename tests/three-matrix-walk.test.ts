import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { updateSkeleton, updateVisibleMatrixWorld } from '@/components/three/matrixWalk'

describe('the room matrix walk', () => {
  it('leaves hidden subtrees alone and catches them up the moment they are shown', () => {
    const root = new THREE.Group()
    const hidden = new THREE.Group()
    const frozen = new THREE.Group()
    const leaf = new THREE.Mesh()
    root.add(hidden)
    hidden.add(frozen)
    frozen.add(leaf)
    frozen.position.set(0, 2, 0)
    frozen.updateMatrix()
    frozen.matrixAutoUpdate = false
    updateVisibleMatrixWorld(root)
    hidden.visible = false
    root.position.set(5, 0, 0)
    updateVisibleMatrixWorld(root)
    // The hidden object itself is where it should be; below it nothing was touched.
    expect(hidden.matrixWorld.elements[12]).toBe(5)
    expect(leaf.matrixWorld.elements[12]).toBe(0)
    hidden.visible = true
    updateVisibleMatrixWorld(root)
    expect(leaf.matrixWorld.elements.slice(12, 15)).toEqual([5, 2, 0])
  })

  it('keeps the walks of cameras, skinned meshes and opted-out objects', () => {
    const root = new THREE.Group()
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, 0, 3)
    const chip = new THREE.Mesh()
    chip.position.set(1, 1, 1)
    chip.updateMatrixWorld = () => {}
    root.add(camera, chip)
    updateVisibleMatrixWorld(root)
    expect(camera.matrixWorldInverse.elements[14]).toBe(-3)
    expect(chip.matrixWorld.elements[12]).toBe(0)
  })

  it('writes the same bone matrices as three', () => {
    const bones = [0, 1, 2].map(index => {
      const bone = new THREE.Bone()
      bone.position.set(index, 0.5 * index, -index)
      bone.rotation.set(0.3 * index, 0.2, -0.4 * index)
      bone.scale.setScalar(1 + index * 0.1)
      return bone
    })
    bones[0]!.add(bones[1]!)
    bones[1]!.add(bones[2]!)
    bones[0]!.updateMatrixWorld(true)
    const skeleton = new THREE.Skeleton(bones)
    bones[1]!.rotation.x = 1.1
    bones[0]!.updateMatrixWorld(true)
    skeleton.update()
    const expected = Array.from(skeleton.boneMatrices as Float32Array)
    ;(skeleton.boneMatrices as Float32Array).fill(9)
    updateSkeleton.call(skeleton)
    Array.from(skeleton.boneMatrices as Float32Array).forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 6))
  })
})
