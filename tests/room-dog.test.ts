import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  DOG_BED,
  DOG_CIRCLE_TURNS,
  DOG_REST_MAX_SECONDS,
  DOG_REST_MIN_SECONDS,
  DOG_ROUTINE_SECONDS,
  DOG_SCALE,
  DOG_START,
  DOG_WALK_DISTANCE,
  DOG_WALL_X,
  DogBrain,
  applyDogSkeleton,
  buildDogMeshData,
  createDogRig,
  setDogMeshData,
  createDogPose,
  createDogSkeleton,
  getDogPathLength,
  getDogRoutinePose,
  solveDogSkeleton,
} from '@/components/three/roomDog'

const FPS = 60
/** Nose and paw reach from the body centre, world units (the model is 1.75 long ahead of centre). */
const NOSE_REACH = 1.75 * DOG_SCALE
const PAW_REACH = 1.0 * DOG_SCALE
/** Tail tip behind the body centre when it is held out level. */
const TAIL_REACH = 1.85 * DOG_SCALE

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

  it('no popping: body, legs, neck and tail change a little each frame', () => {
    const pose = createDogPose()
    const now = createDogSkeleton()
    let before: number[] | null = null
    let worst = 0
    for (let frame = 0; frame <= DOG_ROUTINE_SECONDS * FPS; frame += 1) {
      getDogRoutinePose(frame / FPS, 1, pose)
      solveDogSkeleton(pose, now)
      const values = [pose.u, pose.v, pose.yaw, now.bodyY, now.pitch, now.neck, now.headPitch, now.tail, ...now.legs.flatMap(leg => [leg.upper, leg.lower])]
      for (const value of values) expect(Number.isFinite(value)).toBe(true)
      if (before) values.forEach((value, index) => { worst = Math.max(worst, Math.abs(value - before![index]!)) })
      before = values
    }
    // Under 0.09 (radians or units) per 1/60 s: about 5 degrees a frame at the very fastest.
    expect(worst).toBeLessThan(0.09)
  })

  it('paws stay on the bed: planted while it rises and sinks, never under the surface', () => {
    const pose = createDogPose()
    const skeleton = createDogSkeleton()
    const rest: number[] = []
    for (let frame = 0; frame <= DOG_ROUTINE_SECONDS * FPS; frame += 1) {
      getDogRoutinePose(frame / FPS, 1, pose)
      solveDogSkeleton(pose, skeleton)
      skeleton.legs.forEach((leg, index) => {
        expect(leg.pawY).toBeGreaterThan(0.05)
        expect(leg.pawY).toBeLessThan(0.3)
        if (pose.gait === 0) {
          // Standing up and lying down: each paw slides under a quarter of a unit in all.
          if (rest[index] === undefined) rest[index] = leg.pawZ
          expect(Math.abs(leg.pawZ - rest[index]!)).toBeLessThan(0.3)
        }
      })
      // The belly never sinks into the bed and the back never tips over.
      expect(skeleton.bodyY).toBeGreaterThan(0.38)
      expect(Math.abs(skeleton.pitch)).toBeLessThan(0.6)
    }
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

  it('stays on the bed and off the wall the whole time', () => {
    const frames = runBrain(300)
    const bedMinX = DOG_BED.x - DOG_BED.width / 2
    const bedMinZ = DOG_BED.z - DOG_BED.length / 2
    const bedMaxZ = DOG_BED.z + DOG_BED.length / 2
    let noseX = -Infinity
    let pawMinX = Infinity
    let pawMinZ = Infinity
    let pawMaxZ = -Infinity
    for (const frame of frames) {
      const fx = Math.sin(frame.heading)
      const fz = Math.cos(frame.heading)
      noseX = Math.max(noseX, frame.x + fx * NOSE_REACH, frame.x - fx * TAIL_REACH)
      for (const along of [PAW_REACH, -PAW_REACH]) {
        pawMinX = Math.min(pawMinX, frame.x + fx * along)
        pawMinZ = Math.min(pawMinZ, frame.z + fz * along)
        pawMaxZ = Math.max(pawMaxZ, frame.z + fz * along)
      }
    }
    // Nose and tail tip against the wall.
    expect(noseX).toBeLessThan(DOG_WALL_X - 0.05)
    // Paws (front and back) on the mattress.
    expect(pawMinX).toBeGreaterThan(bedMinX + 0.1)
    expect(pawMinZ).toBeGreaterThan(bedMinZ + 0.1)
    expect(pawMaxZ).toBeLessThan(bedMaxZ - 0.1)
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

describe('basement dog mesh', () => {
  const material = new THREE.MeshBasicMaterial()
  const rig = createDogRig(material, material, material)
  const geometry = rig.skin.geometry

  it('is one skinned mesh in three groups (coat, eyes, nose), at a modest triangle count', () => {
    expect(geometry.groups.map(group => group.materialIndex)).toEqual([0, 1, 2])
    expect(rig.triangles).toBeGreaterThan(8000)
    expect(rig.triangles).toBeLessThan(24000)
    for (const name of ['position', 'normal', 'color', 'uv', 'skinIndex', 'skinWeight']) expect(geometry.getAttribute(name)).toBeTruthy()
  })

  it('every vertex is fully weighted to real bones', () => {
    const index = geometry.getAttribute('skinIndex')
    const weight = geometry.getAttribute('skinWeight')
    for (let vertex = 0; vertex < weight.count; vertex += 1) {
      let sum = 0
      for (let slot = 0; slot < 4; slot += 1) {
        sum += weight.getComponent(vertex, slot)
        expect(index.getComponent(vertex, slot)).toBeLessThan(rig.skeleton.bones.length)
      }
      expect(sum).toBeCloseTo(1, 4)
    }
  })

  it('posed, it stays on the bed and inside the reach the room tests assume', () => {
    const skeleton = createDogSkeleton()
    const v = new THREE.Vector3()
    const position = geometry.getAttribute('position')
    for (const pose of [{ ...createDogPose() }, { ...createDogPose(), head: 0.8 }, { ...createDogPose(), front: 1, rear: 1, head: 1 }]) {
      solveDogSkeleton(pose, skeleton)
      applyDogSkeleton(rig, skeleton, pose, 0, 0)
      rig.root.updateMatrixWorld(true)
      rig.skeleton.update()
      let minY = Infinity
      let maxZ = -Infinity
      let minZ = Infinity
      for (let vertex = 0; vertex < position.count; vertex += 1) {
        v.fromBufferAttribute(position, vertex)
        rig.skin.applyBoneTransform(vertex, v)
        v.applyMatrix4(rig.skin.matrixWorld)
        minY = Math.min(minY, v.y)
        maxZ = Math.max(maxZ, v.z)
        minZ = Math.min(minZ, v.z)
      }
      // World units from the dog's origin on the mattress.
      expect(minY).toBeGreaterThan(-0.12)
      // The nose reaches about 1.95 (the old model reached about 2.0): no further than before.
      expect(maxZ).toBeLessThan(2.05)
      expect(-minZ).toBeLessThan(TAIL_REACH + 0.1)
    }
  })
})

describe('basement dog mesh, built later (the room worker path)', () => {
  it('starts empty with the same attributes, and the handed-over mesh is the one built in place', () => {
    const material = new THREE.MeshBasicMaterial()
    const ready = createDogRig(material, material, material)
    const later = createDogRig(material, material, material, null)
    expect(later.triangles).toBe(0)
    const names = Object.keys(ready.skin.geometry.attributes).sort()
    expect(Object.keys(later.skin.geometry.attributes).sort()).toEqual(names)
    for (const name of names) expect(later.skin.geometry.getAttribute(name).itemSize).toBe(ready.skin.geometry.getAttribute(name).itemSize)
    setDogMeshData(later, buildDogMeshData())
    expect(later.triangles).toBe(ready.triangles)
    expect(later.skin.geometry.groups).toEqual(ready.skin.geometry.groups)
    for (const name of [...names, 'index']) {
      const a = name === 'index' ? ready.skin.geometry.index!.array : ready.skin.geometry.getAttribute(name).array
      const b = name === 'index' ? later.skin.geometry.index!.array : later.skin.geometry.getAttribute(name).array
      expect(b.constructor).toBe(a.constructor)
      expect(Buffer.from(b.buffer, b.byteOffset, b.byteLength).equals(Buffer.from(a.buffer, a.byteOffset, a.byteLength))).toBe(true)
    }
    // Same bind.
    later.skeleton.boneInverses.forEach((inverse, index) => expect(inverse.equals(ready.skeleton.boneInverses[index]!)).toBe(true))
  })
})
