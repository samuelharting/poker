import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { parseGltf } from '@/components/three/gltfLoader'
import {
  attachCompanionBody, createCompanion, createCompanionRandom, ENTRANCE_SPIN, GESTURE_DURATIONS, getEntranceDuration,
  getEntranceSpin, pickCompanionGesture, SEAT_ONLY_GESTURES, triggerCompanionGesture, updateCompanion,
  type CompanionGesture, type CompanionState,
} from '@/components/three/companion3D'
import { createCompanionBody, insideCompanionOutline, prepareCompanionBodyTemplate, type CompanionBodyTemplate } from '@/components/three/companionRig'
import { ENTRANCE_WALK_SECONDS, WALK, walkPhase, walkSeconds } from '@/components/three/companionMotion'
import { DESKTOP_CAMERA_FRAMING } from '@/components/three/cameraFraming'
import { TABLE_SEAT_POSITIONS } from '@/components/three/tableWagerLayout'

/** How Lady Luck moves, measured on her real skeleton at 60 fps (no WebGL needed). */

const GLB = path.resolve(__dirname, '../public/models/avatars/rocketbox/lady-luck.glb')
let template: CompanionBodyTemplate

beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  const buffer = readFileSync(GLB)
  template = prepareCompanionBodyTemplate((await parseGltf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))).scene, GLB)
}, 30_000)
afterAll(() => { vi.unstubAllGlobals() })

function stage(visualSeat: 0 | 2 | 4 | 7, options: { reducedMotion?: boolean; id?: string } = {}) {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(DESKTOP_CAMERA_FRAMING.fov, 1.6, 0.1, 60)
  camera.position.set(...DESKTOP_CAMERA_FRAMING.position)
  camera.lookAt(new THREE.Vector3(...DESKTOP_CAMERA_FRAMING.lookAt))
  camera.updateMatrixWorld()
  const seat = new THREE.Group()
  const [x, y, z] = TABLE_SEAT_POSITIONS[visualSeat]
  seat.position.set(x, y, z)
  seat.rotation.y = Math.atan2(x, z)
  scene.add(seat)
  const runtime = createCompanion(scene)
  const body = createCompanionBody(template)
  attachCompanionBody(runtime, body)
  let time = 0
  let state: CompanionState = { id: options.id ?? 'll-real', ownerId: 'bob', reason: 'streak', streak: 2, mood: 'arrive', since: 1, muted: false }
  let gestures = false
  const step = () => {
    time += 1 / 60
    if (!gestures) runtime.anim.nextGestureAt = time + 100
    updateCompanion(runtime, {
      time, delta: 1 / 60, reducedMotion: Boolean(options.reducedMotion), state, ownerSeat: seat, ownerIsHero: visualSeat === 0, camera,
    })
  }
  const run = (seconds: number, each?: (seconds: number) => void) => {
    for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) {
      step()
      each?.(time)
    }
  }
  return { runtime, body, camera, scene, run, allowGestures: () => { gestures = true; runtime.anim.nextGestureAt = 0 }, setMood: (mood: 'cheer' | 'sulk_leave') => { state = { ...state!, mood, since: state!.since + 1 } } }
}

/** Watches her for a while: how far a planted foot slid, and the fastest her hands moved or turned, in her own metres. */
function watch(subject: ReturnType<typeof stage>, seconds: number) {
  const { runtime, body, run } = subject
  const worst = { slide: 0, footGap: 0, inside: 0, handSpeed: 0, handTurn: 0, elbowSpeed: 0, bend: 0, moved: 0 }
  const chest = body.bones.get('Bip01_Spine2')!
  const rest = body.rest.get(chest)!
  let last: { balls: (THREE.Vector3 | null)[]; hands: THREE.Vector3[]; elbows: THREE.Vector3[]; turns: THREE.Quaternion[] } | null = null
  run(seconds, () => {
    if (!runtime.group.visible) return
    const scale = body.scene.matrixWorld.getMaxScaleOnAxis()
    const toChest = chest.matrixWorld.clone().invert().premultiply(rest.model)
    const chestTurn = chest.getWorldQuaternion(new THREE.Quaternion()).invert()
    const balls = runtime.motion.pose.feet.map((foot, index) => (
      foot.down && foot.pitch >= 0 ? new THREE.Vector3().setFromMatrixPosition(body.toes[index]!.matrixWorld) : null
    ))
    const elbows = body.arms.map(limb => new THREE.Vector3().setFromMatrixPosition(limb.lower.matrixWorld).applyMatrix4(toChest))
    const hands = body.arms.map(limb => new THREE.Vector3().setFromMatrixPosition(limb.end.matrixWorld).applyMatrix4(toChest))
    const turns = body.arms.map(limb => chestTurn.clone().multiply(limb.end.getWorldQuaternion(new THREE.Quaternion())))
    for (const index of [0, 1]) {
      worst.footGap = Math.max(worst.footGap, body.state.footGap[index]!)
      const shoulder = new THREE.Vector3().setFromMatrixPosition(body.arms[index]!.upper.matrixWorld).applyMatrix4(toChest)
      const upper = elbows[index]!.clone().sub(shoulder)
      worst.bend = Math.max(worst.bend, upper.angleTo(hands[index]!.clone().sub(elbows[index]!)))
      for (const share of [0, 0.3, 0.6, 0.9]) {
        worst.inside = Math.max(worst.inside, insideCompanionOutline(elbows[index]!.clone().lerp(hands[index]!, share), 0.02))
      }
      if (!last) continue
      const before = last.balls[index]
      const now = balls[index]
      if (before && now) worst.slide = Math.max(worst.slide, before.distanceTo(now) / scale)
      const travel = last.hands[index]!.distanceTo(hands[index]!)
      worst.moved += travel
      worst.handSpeed = Math.max(worst.handSpeed, travel * 60)
      worst.elbowSpeed = Math.max(worst.elbowSpeed, last.elbows[index]!.distanceTo(elbows[index]!) * 60)
      worst.handTurn = Math.max(worst.handTurn, last.turns[index]!.angleTo(turns[index]!) * 60)
    }
    last = { balls, hands, elbows, turns }
  })
  return worst
}

describe('Lady Luck walks, turns and stands', () => {
  it('paces a walk evenly, with a smooth stop', () => {
    const total = walkSeconds(5, false, true)
    let last = 0
    let lastRate = WALK.speed / WALK.step
    for (let t = 1 / 60; t <= total + 0.1; t += 1 / 60) {
      const phase = walkPhase(t, 5, false, true)
      const rate = (phase - last) * 60
      expect(phase).toBeGreaterThanOrEqual(last)
      expect(Math.abs(rate - lastRate)).toBeLessThan(0.12)
      last = phase
      lastRate = rate
    }
    expect(last).toBe(5)
    expect(lastRate).toBeLessThan(0.05)
  })

  it('walks up with planted feet: no foot slides, no leg is overstretched, her arms swing clear of her', () => {
    for (const seat of [4, 2, 7, 0] as const) {
      const her = stage(seat)
      her.run(1 / 60)
      const start = her.runtime.group.position.clone()
      const worst = watch(her, ENTRANCE_WALK_SECONDS)
      const scale = her.body.scene.matrixWorld.getMaxScaleOnAxis()
      // A real walk: a good few steps, not a shuffle on the spot.
      expect(start.distanceTo(her.runtime.group.position) / scale, `seat ${seat}`).toBeGreaterThan(1.4)
      expect(worst.slide, `seat ${seat}`).toBeLessThan(0.006)
      expect(worst.footGap, `seat ${seat}`).toBeLessThan(0.035)
      expect(worst.inside, `seat ${seat}`).toBeLessThan(0.005)
      expect(worst.handSpeed, `seat ${seat}`).toBeLessThan(3)
    }
  })

  it('does one full turn in place on her feet, her back to him half way, and ends facing the same way', () => {
    expect(getEntranceSpin(ENTRANCE_SPIN.start)).toBe(0)
    expect(getEntranceSpin(ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds / 2)).toBeCloseTo(Math.PI)
    expect(getEntranceSpin(ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds)).toBeCloseTo(Math.PI * 2)
    expect(getEntranceSpin(ENTRANCE_SPIN.start + 1, true)).toBe(0)
    const her = stage(4)
    const camera = her.camera.matrixWorld.clone()
    her.run(ENTRANCE_SPIN.start - 0.05)
    const facing = her.runtime.group.rotation.y
    const spot = her.runtime.group.position.clone()
    let headAhead = 0
    let shouldersBehind = 0
    const yawOf = (name: string) => {
      const bone = her.body.bones.get(name)!
      const turn = bone.getWorldQuaternion(new THREE.Quaternion()).multiply(her.body.rest.get(bone)!.modelQuaternion.clone().invert())
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(turn)
      return Math.atan2(forward.x, forward.z)
    }
    const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
    const worst = watch({
      ...her,
      run: (seconds, each) => her.run(seconds, time => {
        each?.(time)
        const direction = Math.sign(wrap(her.runtime.group.rotation.y - facing)) || 1
        if (time > ENTRANCE_SPIN.start + 0.7 && time < ENTRANCE_SPIN.start + 1.3) {
          headAhead += wrap(yawOf('Bip01_Head') - yawOf('Bip01_Pelvis')) * direction
          shouldersBehind += wrap(yawOf('Bip01_Pelvis') - yawOf('Bip01_Spine2')) * direction
        }
        expect(her.runtime.group.position.distanceTo(spot)).toBeLessThan(0.06)
      }),
    }, ENTRANCE_SPIN.seconds)
    expect(worst.slide).toBeLessThan(0.009)
    expect(worst.footGap).toBeLessThan(0.035)
    expect(worst.inside).toBeLessThan(0.005)
    // Not a statue: the head leads the hips, the shoulders follow them.
    expect(headAhead).toBeGreaterThan(0)
    expect(shouldersBehind).toBeGreaterThan(0)
    expect(Math.abs(wrap(her.runtime.group.rotation.y - facing))).toBeLessThan(0.05)
    expect(her.camera.matrixWorld.equals(camera)).toBe(true)
  })

  it('with reduced motion she is simply there: no walk, no spin, no steps', () => {
    const her = stage(4, { reducedMotion: true })
    her.run(1 / 60)
    const start = her.runtime.group.position.clone()
    const yaw = her.runtime.group.rotation.y
    her.run(8)
    expect(getEntranceDuration(true)).toBeLessThan(1)
    expect(her.runtime.group.position.distanceTo(start)).toBeLessThan(0.02)
    expect(Math.abs(her.runtime.group.rotation.y - yaw)).toBeLessThan(0.05)
  })

  it('stands on one hip, changes hip now and then, and never fidgets', () => {
    const her = stage(4)
    her.run(getEntranceDuration(false) + 4)
    const sides = new Set<boolean>()
    let shifts = 0
    let before = her.runtime.motion.s.weightLeft
    const worst = watch({
      ...her,
      run: (seconds, each) => her.run(seconds, time => {
        each?.(time)
        const now = her.runtime.motion.s.weightLeft
        if (now !== before) shifts += 1
        before = now
        sides.add(now)
      }),
    }, 40)
    expect(sides.size).toBe(2)
    expect(shifts).toBeGreaterThanOrEqual(2)
    expect(shifts).toBeLessThanOrEqual(5)
    expect(worst.slide).toBeLessThan(0.004)
    expect(worst.inside).toBeLessThan(0.005)
    expect(worst.handSpeed).toBeLessThan(1.2)
  })

  it('moves the same on every screen (same companion id, any frame rate she is asked at)', () => {
    const one = stage(4, { id: 'll-9-3' })
    const two = stage(4, { id: 'll-9-3' })
    one.allowGestures()
    two.allowGestures()
    const seen: [string[], string[]] = [[], []]
    one.run(60, () => { const name = one.runtime.anim.gesture?.name; if (name && seen[0][seen[0].length - 1] !== name) seen[0].push(name) })
    two.run(60, () => { const name = two.runtime.anim.gesture?.name; if (name && seen[1][seen[1].length - 1] !== name) seen[1].push(name) })
    expect(seen[0].length).toBeGreaterThan(2)
    expect(seen[1]).toEqual(seen[0])
  })

  it('keeps every gesture whole: no wrung wrist, no arm through her body, no pop', () => {
    for (const gesture of Object.keys(GESTURE_DURATIONS) as CompanionGesture[]) {
      const her = stage(4)
      her.run(getEntranceDuration(false) + 4)
      triggerCompanionGesture(her.runtime, gesture)
      expect(her.runtime.anim.gesture?.name).toBe(gesture)
      const worst = watch(her, GESTURE_DURATIONS[gesture] + 1)
      expect(worst.inside, gesture).toBeLessThan(0.005)
      expect(worst.handSpeed, gesture).toBeLessThan(3)
      expect(worst.elbowSpeed, gesture).toBeLessThan(2.2)
      expect(worst.handTurn, gesture).toBeLessThan(12)
      // An elbow folds to about 150 degrees and never the other way.
      expect(worst.bend, gesture).toBeLessThan(2.75)
      expect(worst.slide, gesture).toBeLessThan(0.004)
      expect(her.runtime.anim.gesture, gesture).toBeNull()
    }
  })

  it('walks off and fades, and nothing but her was ever added to the room', () => {
    const her = stage(4)
    // From where she turned she steps across to her spot by his chair, feet planted step by step.
    her.run(getEntranceDuration(false))
    const across = watch(her, 4)
    expect(across.slide).toBeLessThan(0.004)
    expect(across.footGap).toBeLessThan(0.035)
    expect(her.runtime.group.position.distanceTo(her.runtime.anim.placement!.position)).toBeLessThan(0.03)
    // Her hands are empty and no effects live outside her own group.
    expect(her.scene.children).toHaveLength(2)
    const names: string[] = []
    her.runtime.group.traverse(object => { names.push(object.name) })
    expect(names.filter(name => /tray|cocktail|drink|confetti|sparkle|heart/i.test(name))).toEqual([])
    her.setMood('sulk_leave')
    const from = her.runtime.group.position.clone()
    const worst = watch(her, 2.6)
    expect(worst.slide).toBeLessThan(0.006)
    expect(her.runtime.group.position.distanceTo(from)).toBeGreaterThan(1)
    her.run(0.6)
    expect(her.runtime.group.visible).toBe(false)
  })

  it('has a few good moves, and leans on a chair only where there is one', () => {
    expect(SEAT_ONLY_GESTURES).toEqual(['lean'])
    const random = createCompanionRandom(11)
    const seen = new Set<string>()
    let previous: CompanionGesture | null = null
    for (let index = 0; index < 300; index += 1) {
      const next = pickCompanionGesture(index % 2 ? 'flirt' : 'cheer', random, previous, false, SEAT_ONLY_GESTURES)
      expect(next).not.toBe(previous)
      previous = next
      seen.add(next)
    }
    expect(seen.has('lean')).toBe(false)
    expect(seen.size).toBeGreaterThanOrEqual(5)
  })
})
