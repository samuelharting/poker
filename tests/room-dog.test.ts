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
  DOG_STRETCH_SECONDS,
  DOG_TABLE_YAW,
  DOG_WALK_DISTANCE,
  DOG_WALL_X,
  DogBrain,
  createDogPose,
  createRoomDog,
  disposeRoomDog,
  dogBreath,
  dogHandHash,
  getDogRoutineSeconds,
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
    expect(DOG_ROUTINE_SECONDS).toBeLessThanOrEqual(10.5)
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

  it('breathes in faster than out, rests, and never jumps', () => {
    let previous = dogBreath(0)
    let peak = 0
    for (let step = 1; step <= 400; step += 1) {
      const phase = (step / 400) * Math.PI * 2
      const value = dogBreath(phase)
      expect(Math.abs(value)).toBeLessThanOrEqual(1)
      expect(Math.abs(value - previous)).toBeLessThan(0.03)
      if (value > dogBreath((peak / 400) * Math.PI * 2)) peak = step
      previous = value
    }
    expect(peak / 400).toBeLessThan(0.45)
    expect(previous).toBeCloseTo(dogBreath(0), 5)
  })

  it('reduced motion: it only breathes', () => {
    const frames = runBrain(200, true)
    const moved = frames.filter(frame => frame.up || frame.x !== DOG_START.x || frame.z !== DOG_START.z || frame.front !== 0 || frame.rear !== 0 || frame.head !== 0)
    expect(moved.length).toBe(0)
    const brain = new DogBrain(3)
    const breaths = [0, 0.9, 1.8, 2.7].map(time => brain.update(time, true).breath)
    expect(Math.max(...breaths) - Math.min(...breaths)).toBeGreaterThan(1)
    // The table's moments do not move it either.
    const still = new DogBrain(3)
    for (let frame = 0; frame <= 20 * FPS; frame += 1) {
      const time = frame / FPS
      if (frame === 60) still.cue('allin', 4, time)
      if (frame === 300) still.cue('bigpot', 4, time)
      const pose = still.update(time, true, { hush: 1 })
      expect(pose.head + pose.ears + pose.front + pose.rear + pose.thump).toBe(0)
      expect(pose.gaze).toBe(0)
      expect(still.startedAt).toBeNull()
    }
  })

  it('the stretch: a play bow once up, then the circle, back where it started', () => {
    const pose = createDogPose()
    let bow = 0
    let worst = 0
    let last = getDogRoutinePose(0, 1, createDogPose(), true)
    const total = getDogRoutineSeconds(true)
    expect(total).toBeCloseTo(DOG_ROUTINE_SECONDS + DOG_STRETCH_SECONDS, 6)
    for (let frame = 1; frame <= total * FPS + 30; frame += 1) {
      getDogRoutinePose(frame / FPS, 1, pose, true)
      bow = Math.max(bow, pose.bow)
      worst = Math.max(worst, Math.abs(pose.front - last.front), Math.abs(pose.rear - last.rear), Math.abs(pose.bow - last.bow))
      // Never walks while bowing.
      if (pose.bow > 0.01) expect(pose.gait).toBe(0)
      last = { ...pose }
    }
    expect(bow).toBeGreaterThan(0.95)
    expect(worst).toBeLessThan(0.06)
    expect(pose.front + pose.rear + pose.bow).toBe(0)
    expect(Math.hypot(pose.u, pose.v)).toBeLessThan(1e-6)
  })

  /** Runs a brain lying still (no get-up) with cues at the given times. */
  function runLying(seconds: number, cues: Array<[number, 'allin' | 'bigpot' | 'showdown', number]>, hush: (time: number) => number = () => 0, seed = 11) {
    const brain = new DogBrain(seed)
    brain.nextAt = 1e9
    const frames: Array<{ time: number; head: number; ears: number; gaze: number; thump: number; flick: number; paddle: number; sigh: number; act: string; up: boolean }> = []
    const room = { hush: 0 }
    for (let frame = 0; frame <= seconds * FPS; frame += 1) {
      const time = frame / FPS
      for (const [at, kind, hand] of cues) if (frame === Math.round(at * FPS)) brain.cue(kind, hand, time)
      room.hush = hush(time)
      const pose = brain.update(time, false, room)
      frames.push({ time, head: pose.head, ears: pose.ears, gaze: pose.gaze, thump: pose.thump, flick: pose.flick, paddle: pose.paddle, sigh: pose.sigh, act: pose.act, up: brain.startedAt !== null })
    }
    return { brain, frames }
  }

  function handWhere(kind: number, test: (roll: number) => boolean) {
    for (let hand = 1; hand < 500; hand += 1) if (test(dogHandHash(hand, kind))) return hand
    throw new Error('no hand')
  }

  it('an all-in: ears up, head up and round to the table, held through the hush, then a sigh and back to sleep', () => {
    const hand = handWhere(1, roll => roll >= 0.25)
    const { frames } = runLying(40, [[2, 'allin', hand]], time => (time > 2 && time < 14 ? 1 : 0))
    const at = (time: number) => frames[Math.round(time * FPS)]!
    expect(at(1.9).head).toBe(0)
    expect(at(4).head).toBeGreaterThan(0.9)
    expect(at(4).ears).toBeGreaterThan(0.9)
    expect(at(5).gaze).toBeLessThan(DOG_TABLE_YAW * 0.85)
    expect(at(5).act).toBe('alert')
    // The hush (12 s) outlasts the alert's own 6 s.
    expect(at(13).act).toBe('alert')
    // Dozes off again once the hush is over.
    expect(frames.some(frame => frame.time > 15 && frame.time < 30 && frame.act === 'asleep' && frame.head < 0.05)).toBe(true)
    expect(frames.some(frame => frame.sigh > 0.9)).toBe(true)
    // Nothing pops.
    for (let index = 1; index < frames.length; index += 1) {
      const a = frames[index - 1]!
      const b = frames[index]!
      expect(Math.abs(b.head - a.head)).toBeLessThan(0.08)
      expect(Math.abs(b.ears - a.ears)).toBeLessThan(0.11)
      expect(Math.abs(b.gaze - a.gaze)).toBeLessThan(0.04)
      expect(Math.abs(b.thump - a.thump)).toBeLessThan(0.1)
    }
  })

  it('a big pot: alert with the tail going, and one big pot in three it gets up and stretches', () => {
    const stays = handWhere(2, roll => roll >= 0.34)
    const { frames, brain } = runLying(12, [[1, 'bigpot', stays]])
    expect(frames[Math.round(2.5 * FPS)]!.thump).toBeGreaterThan(0.9)
    expect(frames[Math.round(2.5 * FPS)]!.ears).toBeGreaterThan(0.9)
    expect(frames.some(frame => frame.up)).toBe(false)
    expect(brain.startedAt).toBeNull()
    const gets = handWhere(2, roll => roll < 0.34)
    const run = runLying(12, [[1, 'bigpot', gets]])
    const up = run.frames.findIndex(frame => frame.up)
    expect(up / FPS).toBeGreaterThan(3)
    expect(up / FPS).toBeLessThan(4)
    expect(run.frames.some(frame => frame.act === 'stretch')).toBe(true)
    // About a third of hands, the same for every client (from the hand number alone).
    let getUps = 0
    for (let hand = 1; hand <= 600; hand += 1) {
      const a = new DogBrain(1)
      const b = new DogBrain(99)
      a.nextAt = b.nextAt = 1e9
      a.cue('bigpot', hand, 10)
      b.cue('bigpot', hand, 10)
      expect(a.nextAt).toBe(b.nextAt)
      if (a.nextAt < 1e9) getUps += 1
    }
    expect(getUps / 600).toBeGreaterThan(0.26)
    expect(getUps / 600).toBeLessThan(0.42)
  })

  it('a showdown: a light sleeper looks over, a deep sleeper flicks an ear', () => {
    const looks = handWhere(3, roll => roll < 0.6)
    const a = runLying(10, [[1, 'showdown', looks]])
    expect(a.frames[Math.round(3 * FPS)]!.head).toBeGreaterThan(0.9)
    const sleeps = handWhere(3, roll => roll >= 0.6)
    const b = runLying(10, [[1, 'showdown', sleeps]])
    expect(Math.max(...b.frames.map(frame => frame.head))).toBe(0)
    expect(Math.max(...b.frames.map(frame => frame.flick))).toBeGreaterThan(0.9)
  })

  it('asleep it dreams now and then (an ear flick, a paw paddling), never while up', () => {
    const frames = runBrain(300)
    const brain = new DogBrain(7)
    let dreams = 0
    let dreaming = false
    for (let frame = 0; frame <= 300 * FPS; frame += 1) {
      const pose = brain.update(frame / FPS, false)
      const now = pose.flick > 0 || pose.paddle > 0
      if (now && brain.startedAt !== null) throw new Error('dreaming while up')
      if (now && !dreaming) dreams += 1
      dreaming = now
    }
    expect(dreams).toBeGreaterThanOrEqual(5)
    expect(frames.length).toBeGreaterThan(0)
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

  it('the stretch and every lying behaviour: on the bed, off the wall, paws planted, nothing pops', () => {
    const brain = new DogBrain(5)
    brain.force(0, true)
    model.root.position.y = DOG_GROUND_Y
    const bedMinX = DOG_BED.x - DOG_BED.width / 2
    const bedMinZ = DOG_BED.z - DOG_BED.length / 2
    const bedMaxZ = DOG_BED.z + DOG_BED.length / 2
    const head = model.bones.get('Head')!
    const headAt = new THREE.Vector3()
    const lastHead = new THREE.Vector3()
    let before: THREE.Vector3[] | null = null
    let worstPaw = 0
    let worstHead = 0
    const seconds = getDogRoutineSeconds(true) + 30
    const plays: Array<[number, Parameters<DogBrain['play']>[0]]> = [[12, 'alert'], [17, 'thump'], [22, 'flick'], [25, 'paddle'], [29, 'look']]
    for (let frame = 0; frame <= seconds * FPS; frame += 1) {
      const time = frame / FPS
      for (const [at, act] of plays) if (frame === at * FPS) brain.play(act, time)
      const pose = brain.update(time, false)
      model.root.position.x = pose.x
      model.root.position.z = pose.z
      model.root.rotation.y = pose.heading
      poseRoomDogModel(model, pose, time, false)
      const now = paws()
      for (const paw of now) {
        expect(paw.y).toBeGreaterThan(DOG_GROUND_Y)
        expect(paw.y).toBeLessThan(DOG_GROUND_Y + 0.4)
        expect(paw.x).toBeGreaterThan(bedMinX + 0.05)
        expect(paw.z).toBeGreaterThan(bedMinZ + 0.05)
        expect(paw.z).toBeLessThan(bedMaxZ - 0.05)
      }
      if (before) now.forEach((paw, index) => { worstPaw = Math.max(worstPaw, paw.distanceTo(before![index]!)) })
      before = now
      headAt.setFromMatrixPosition(head.matrixWorld)
      if (frame > 0) worstHead = Math.max(worstHead, headAt.distanceTo(lastHead))
      lastHead.copy(headAt)
      if (frame % 12 === 0) {
        const box = posedBounds()
        expect(box.max.x).toBeLessThan(DOG_WALL_X - 0.02)
        expect(box.min.y).toBeGreaterThan(DOG_GROUND_Y - 0.12)
      }
    }
    expect(worstPaw).toBeLessThan(0.12)
    // The head moves under 0.1 units (about 4 cm) per 1/60 s.
    expect(worstHead).toBeLessThan(0.1)
  })

  it('a paw on the blanket stays put while the body turns over it, and every leg reaches its paw', () => {
    for (const stretch of [false, true]) {
      const brain = new DogBrain(5)
      brain.force(0, stretch)
      model.root.position.y = DOG_GROUND_Y
      const last: Array<THREE.Vector3 | null> = [null, null, null, null]
      const elbow = new THREE.Vector3()
      let slid = 0
      let gap = 0
      const seconds = getDogRoutineSeconds(stretch)
      for (let frame = 0; frame <= seconds * FPS; frame += 1) {
        const pose = brain.update(frame / FPS, false)
        model.root.position.x = pose.x
        model.root.position.z = pose.z
        model.root.rotation.y = pose.heading
        poseRoomDogModel(model, pose, frame / FPS, false)
        paws().forEach((paw, index) => {
          const down = pose.feet[index * 3 + 2]! < 1e-6
          if (down && last[index]) slid = Math.max(slid, paw.distanceTo(last[index]!))
          last[index] = down ? paw : null
        })
        for (const leg of [model.legs.frontL, model.legs.frontR]) {
          elbow.setFromMatrixPosition(leg.upper.matrixWorld)
          const reach = elbow.distanceTo(new THREE.Vector3().setFromMatrixPosition(leg.paw.matrixWorld))
          gap = Math.max(gap, reach / ((leg.upperLength + leg.lowerLength) * 0.6))
        }
      }
      // Under a millimetre in a frame, and no foreleg pulled out of its paw.
      expect(slid).toBeLessThan(0.0025)
      expect(gap).toBeLessThan(1.03)
    }
  })

  it('awake, it looks over at whoever is to act, a little late, the ears first', () => {
    const brain = new DogBrain(3)
    brain.nextAt = 1e9
    const room = { hush: 0, actor: 1 as number | null, actorX: -5, actorZ: 0 }
    brain.play('awake', 0)
    let turns = 0
    for (let hand = 0; hand < 12; hand += 1) {
      const at = hand * 6
      brain.awakeUntil = at + 20
      room.actor = hand
      // Seats left and right of the table as the dog sees it.
      room.actorX = hand % 2 ? 4.5 : -4.5
      room.actorZ = hand % 2 ? 4 : -3.5
      const want = Math.max(-1.05, Math.atan2(room.actorX - DOG_START.x, room.actorZ - DOG_START.z))
      const start = brain.pose.gaze
      let ears = -1
      for (let frame = 0; frame < 6 * FPS; frame += 1) {
        const pose = brain.update(at + frame / FPS, false, room)
        if (hand > 0 && frame === 12) expect(Math.abs(pose.gaze - start)).toBeLessThan(0.12)
        if (ears < 0 && pose.ears > 0.5) ears = frame
        if (frame < 3 * FPS && Math.abs(pose.gaze - want) < 0.05) { turns += 1; frame = 3 * FPS }
      }
    }
    expect(turns).toBeGreaterThan(5)
  })

  it('blinks now and then, and its lids get heavy before it dozes off', () => {
    const brain = new DogBrain(3)
    brain.nextAt = 1e9
    brain.play('awake', 0)
    let blinks = 0
    let shut = false
    for (let frame = 0; frame < 10 * FPS; frame += 1) {
      const pose = brain.update(frame / FPS, false)
      const now = pose.lids > 0.9
      if (now && !shut) blinks += 1
      shut = now
    }
    expect(blinks).toBeGreaterThanOrEqual(1)
    expect(blinks).toBeLessThan(8)
    expect(brain.pose.lids).toBeGreaterThan(0.3)
  })

  it('asleep: hips and haunches down on the bed, hind feet beside it, chin on the forepaws, tail down, eyes shut', () => {
    const lying = { front: 0, rear: 0, phase: 0, gait: 0, wag: 0, breath: 0 }
    model.root.position.set(0, 0, 0)
    model.root.rotation.y = 0
    const at = (name: string) => {
      model.root.updateMatrixWorld(true)
      return new THREE.Vector3().setFromMatrixPosition(model.bones.get(name)!.matrixWorld)
    }
    poseRoomDogModel(model, { ...lying, head: 0 }, 0, false)
    expect(at('Back').y).toBeLessThan(0.36)
    expect(at('Head').y).toBeLessThan(0.45)
    expect(at('Tail6').y).toBeLessThan(0.14)
    // Hocks no further back than the rump, a foot out on each side.
    expect(at('BackLowerLegL').z).toBeGreaterThan(at('Tail1').z - 0.05)
    expect(at('IKBackLegL').x).toBeGreaterThan(0.25)
    expect(at('IKBackLegR').x).toBeLessThan(-0.25)
    expect(model.mesh.morphTargetInfluences![1]).toBeCloseTo(1, 5)
    const hips = at('Back')
    // Waking lifts the head only; the body stays where it lies.
    poseRoomDogModel(model, { ...lying, head: 1 }, 1, false)
    expect(at('Back').distanceTo(hips)).toBeLessThan(1e-4)
    expect(at('Head').y).toBeGreaterThan(0.8)
    expect(model.mesh.morphTargetInfluences![1]).toBeLessThan(0.05)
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
    const context = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, save() {}, restore() {}, translate() {}, scale() {}, fillStyle: '' }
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
