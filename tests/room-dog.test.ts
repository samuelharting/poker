import * as THREE from 'three'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  DOG_BED,
  DOG_CIRCLE_TURNS,
  DOG_GROUND_Y,
  DOG_REST_MAX_SECONDS,
  DOG_REST_MIN_SECONDS,
  DOG_ROUTINE_SECONDS,
  DOG_START,
  DOG_WALK_DISTANCE,
  DOG_WALL_X,
  DogBrain,
  createDogPose,
  createRoomDog,
  disposeRoomDog,
  getDogPathLength,
  getDogRoutinePose,
  updateRoomDog,
} from '@/components/three/roomDog'
import { createRoomDogModel, poseRoomDogModel, type RoomDogModel } from '@/components/three/roomDogModel'
import { parseGltf } from '@/components/three/gltfLoader'

const FPS = 60
const GLB = path.resolve(__dirname, '../public/models/dog/dog.glb')

function runBrain(seconds: number, reducedMotion = false, seed = 7) {
  const brain = new DogBrain(seed)
  const frames: Array<{ time: number; x: number; z: number; heading: number; front: number; rear: number; gait: number; head: number; up: boolean }> = []
  for (let frame = 0; frame <= seconds * FPS; frame += 1) {
    const time = frame / FPS
    const pose = brain.update(time, reducedMotion)
    frames.push({ time, x: pose.x, z: pose.z, heading: pose.heading, front: pose.front, rear: pose.rear, gait: pose.gait, head: pose.head, up: brain.startedAt !== null })
  }
  return frames
}

describe('basement dog', () => {
  it('the routine starts and ends lying down and fits a short clip', () => {
    const pose = createDogPose()
    getDogRoutinePose(0, 1, pose)
    expect(pose).toMatchObject({ u: 0, v: 0, yaw: 0, front: 0, rear: 0, gait: 0, head: 0 })
    getDogRoutinePose(DOG_ROUTINE_SECONDS, 1, pose)
    expect(pose.front).toBeCloseTo(0, 5)
    expect(pose.rear).toBeCloseTo(0, 5)
    expect(pose.gait).toBe(0)
    expect(DOG_ROUTINE_SECONDS).toBeLessThanOrEqual(9.5)
    // It really stands in the middle.
    getDogRoutinePose(DOG_ROUTINE_SECONDS * 0.5, 1, pose)
    expect(pose.front).toBeCloseTo(1, 5)
    expect(pose.rear).toBeCloseTo(1, 5)
  })

  it('walks a few steps (under a metre), circles, and never moves while it is down', () => {
    // All the steps it takes, in metres (one unit is about 0.37 m).
    expect(getDogPathLength() * 0.37).toBeLessThan(1)
    expect(DOG_WALK_DISTANCE).toBeGreaterThanOrEqual(0)
    expect(DOG_CIRCLE_TURNS).toBeGreaterThanOrEqual(1)
    const pose = createDogPose()
    let turned = 0
    let last = 0
    for (let frame = 0; frame <= DOG_ROUTINE_SECONDS * FPS; frame += 1) {
      getDogRoutinePose(frame / FPS, 1, pose)
      turned += Math.abs(pose.yaw - last)
      last = pose.yaw
      // Feet only travel while the dog is fully up.
      if (pose.gait > 0) {
        expect(pose.front).toBeGreaterThan(0.999)
        expect(pose.rear).toBeGreaterThan(0.999)
      }
      // It never strays far from its spot.
      expect(Math.hypot(pose.u, pose.v) * 0.37).toBeLessThan(1)
    }
    expect(turned).toBeCloseTo(DOG_CIRCLE_TURNS * Math.PI * 2, 2)
  })

  it('gets up every 40 to 90 seconds and lies down again where it started, facing the room', () => {
    const frames = runBrain(420)
    const starts: number[] = []
    const ends: number[] = []
    frames.forEach((frame, index) => {
      const was = index > 0 && frames[index - 1]!.up
      if (frame.up && !was) starts.push(frame.time)
      if (!frame.up && was) ends.push(frame.time)
    })
    expect(starts.length).toBeGreaterThanOrEqual(4)
    for (let index = 1; index < starts.length; index += 1) {
      const rest = starts[index]! - ends[index - 1]!
      expect(rest).toBeGreaterThanOrEqual(DOG_REST_MIN_SECONDS - 0.1)
      // A head lift in progress may hold the start a few seconds.
      expect(rest).toBeLessThanOrEqual(DOG_REST_MAX_SECONDS + 5)
    }
    // The world pose never jumps, also across the end of a routine.
    let move = 0
    let turn = 0
    let head = 0
    for (let index = 1; index < frames.length; index += 1) {
      const a = frames[index - 1]!
      const b = frames[index]!
      move = Math.max(move, Math.hypot(b.x - a.x, b.z - a.z))
      turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(b.heading - a.heading), Math.cos(b.heading - a.heading))))
      head = Math.max(head, Math.abs(b.head - a.head))
    }
    expect(move).toBeLessThan(0.03)
    expect(turn).toBeLessThan(0.06)
    expect(head).toBeLessThan(0.08)
    for (const end of ends) {
      const after = frames.find(frame => frame.time > end + 0.5)!
      expect(after.x).toBeCloseTo(DOG_START.x, 5)
      expect(after.z).toBeCloseTo(DOG_START.z, 5)
      expect(Math.cos(after.heading)).toBeCloseTo(1, 5)
      expect(Math.sin(after.heading)).toBeCloseTo(0, 5)
    }
  })

  it('reduced motion: it only breathes', () => {
    const frames = runBrain(200, true)
    const moved = frames.filter(frame => frame.up || frame.x !== DOG_START.x || frame.z !== DOG_START.z || frame.front !== 0 || frame.rear !== 0 || frame.head !== 0)
    expect(moved.length).toBe(0)
    const brain = new DogBrain(3)
    const breaths = [0, 0.9, 1.8, 2.7].map(time => brain.update(time, true).breath)
    expect(Math.max(...breaths) - Math.min(...breaths)).toBeGreaterThan(1)
  })
})


describe('basement dog model (public/models/dog/dog.glb)', () => {
  let model: RoomDogModel

  beforeAll(async () => {
    vi.stubGlobal('self', globalThis)
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
    const buffer = readFileSync(GLB)
    const gltf = await parseGltf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
    model = createRoomDogModel(gltf.scene)
  }, 30_000)

  afterAll(() => {
    model?.dispose()
    vi.unstubAllGlobals()
  })

  it('is a small download: one skinned labrador, compressed', () => {
    expect(readFileSync(GLB).length).toBeLessThan(1.5 * 1024 * 1024)
    expect(model.mesh.isSkinnedMesh).toBe(true)
    expect(model.mesh.castShadow).toBe(false)
    expect(model.materials.length).toBeGreaterThan(0)
    for (const material of model.materials) expect(material.sheen).toBeGreaterThan(0)
  })

  /** World-space bounds of every vertex as posed now. */
  function posedBounds() {
    const box = new THREE.Box3()
    const point = new THREE.Vector3()
    model.root.updateMatrixWorld(true)
    model.root.traverse(object => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      const position = mesh.geometry.getAttribute('position')
      for (let index = 0; index < position.count; index += 7) {
        point.fromBufferAttribute(position, index)
        if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) (mesh as THREE.SkinnedMesh).applyBoneTransform(index, point)
        box.expandByPoint(point.applyMatrix4(mesh.matrixWorld))
      }
    })
    return box
  }

  /** The four paw bones, world space. */
  function paws() {
    return Object.values(model.legs).map(leg => new THREE.Vector3().setFromMatrixPosition(leg.paw.matrixWorld))
  }

  it('through a whole routine: on the bed, off the wall, paws planted, nothing pops', () => {
    const brain = new DogBrain(5)
    brain.force(0)
    model.root.position.y = DOG_GROUND_Y
    const bedMinX = DOG_BED.x - DOG_BED.width / 2
    const bedMinZ = DOG_BED.z - DOG_BED.length / 2
    const bedMaxZ = DOG_BED.z + DOG_BED.length / 2
    let before: THREE.Vector3[] | null = null
    let worstPaw = 0
    for (let frame = 0; frame <= (DOG_ROUTINE_SECONDS + 1) * FPS; frame += 1) {
      const time = frame / FPS
      const pose = brain.update(time, false)
      model.root.position.x = pose.x
      model.root.position.z = pose.z
      model.root.rotation.y = pose.heading
      poseRoomDogModel(model, pose, time, false)
      const now = paws()
      for (const paw of now) {
        expect(Number.isFinite(paw.x + paw.y + paw.z)).toBe(true)
        expect(paw.y).toBeGreaterThan(DOG_GROUND_Y)
        expect(paw.y).toBeLessThan(DOG_GROUND_Y + 0.4)
        expect(paw.x).toBeGreaterThan(bedMinX + 0.05)
        expect(paw.z).toBeGreaterThan(bedMinZ + 0.05)
        expect(paw.z).toBeLessThan(bedMaxZ - 0.05)
      }
      if (before) now.forEach((paw, index) => { worstPaw = Math.max(worstPaw, paw.distanceTo(before![index]!)) })
      before = now
      if (frame % 12 === 0) {
        const box = posedBounds()
        // Nose, tail and flanks stay off the right wall; the belly never sinks through the blanket.
        expect(box.max.x).toBeLessThan(DOG_WALL_X - 0.02)
        expect(box.min.y).toBeGreaterThan(DOG_GROUND_Y - 0.12)
      }
    }
    // A paw moves under 0.12 units (4 cm) per 1/60 s, even mid-stride.
    expect(worstPaw).toBeLessThan(0.12)
  })

  it('lying it is low and long, standing it is a lab-sized dog', () => {
    model.root.position.set(0, 0, 0)
    model.root.rotation.set(0, 0, 0)
    poseRoomDogModel(model, { front: 1, rear: 1, phase: 0, gait: 0, head: 1, wag: 0, breath: 0 }, 0, true)
    const standing = posedBounds()
    poseRoomDogModel(model, { front: 0, rear: 0, phase: 0, gait: 0, head: 0, wag: 0, breath: 0 }, 0, true)
    const lying = posedBounds()
    // One room unit is about 0.37 m: head about 0.7 to 0.9 m up standing.
    expect(standing.max.y * 0.37).toBeGreaterThan(0.6)
    expect(standing.max.y * 0.37).toBeLessThan(0.95)
    expect(lying.max.y).toBeLessThan(standing.max.y * 0.6)
    expect(lying.min.y).toBeGreaterThan(-0.12)
  })
})

describe('basement dog set', () => {
  it('shows the bed at once and no dog until its model is in', () => {
    const context = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => context, addEventListener() {}, removeEventListener() {}, style: {} }) })
    const dog = createRoomDog({ load: false })
    expect(dog.group.getObjectByName('room-dog-bed')).toBeTruthy()
    expect(dog.model).toBeNull()
    expect(dog.shadow.visible).toBe(false)
    updateRoomDog(dog, 1, false)
    disposeRoomDog(dog)
    vi.unstubAllGlobals()
  })
})
