import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { GAZE } from '../components/three/avatarFaceGaze'
import {
  LOOK_MAX_SPEED,
  LOOK_MAX_TOTAL_YAW,
  createAvatarLookOffsets,
  createAvatarLookState,
  lookBearing,
  stepAvatarLook,
  type AvatarLookInput,
} from '../components/three/avatarLook'

const chin = [0, 1.2, -0.1] as const

function input(over: Partial<AvatarLookInput> = {}): AvatarLookInput {
  return {
    time: 0,
    delta: 1 / 60,
    enabled: true,
    calm: false,
    seatInverse: new THREE.Matrix4(),
    chin,
    gazeKind: GAZE.board,
    target: new THREE.Vector3(0, 1.31, -3),
    awayYaw: 0,
    awayPitch: 0,
    animYaw: 0,
    animPitch: 0,
    ...over,
  }
}

const totalYaw = (o: ReturnType<typeof createAvatarLookOffsets>) => o.torso[1] + o.chest[1] + o.neck[1] + o.head[1]

describe('avatarLook: head follows the eyes', () => {
  it('bears straight ahead at zero and turns toward a side target', () => {
    const out: [number, number] = [0, 0]
    lookBearing(new THREE.Matrix4(), chin, new THREE.Vector3(0, 1.31, -3), out)
    expect(Math.abs(out[0])).toBeLessThan(1e-6)
    lookBearing(new THREE.Matrix4(), chin, new THREE.Vector3(-2, 1.31, -0.16), out)
    expect(out[0]).toBeGreaterThan(1.4)
  })

  it('moves smoothly to a share of the turn, under the speed cap, without overshoot', () => {
    const state = createAvatarLookState(0.4)
    const out = createAvatarLookOffsets()
    stepAvatarLook(state, input(), out)
    expect(Math.abs(totalYaw(out))).toBeLessThan(1e-6)
    const side = new THREE.Vector3(-1, 1.31, -1.5)
    let prev = 0
    let peak = 0
    for (let f = 1; f < 180; f += 1) {
      stepAvatarLook(state, input({ time: f / 60, target: side, gazeKind: GAZE.acting }), out)
      const yaw = totalYaw(out)
      expect(Math.abs(yaw - prev) * 60).toBeLessThanOrEqual(LOOK_MAX_SPEED + 1e-6)
      peak = Math.max(peak, yaw)
      prev = yaw
    }
    const want = Math.atan2(1, 1.5 + 0.16) * 0.78
    expect(prev).toBeGreaterThan(want * 0.95)
    expect(peak).toBeLessThan(want * 1.02)
  })

  it('only adds the residual over what the animator already turned', () => {
    const state = createAvatarLookState(0.2)
    const out = createAvatarLookOffsets()
    const side = new THREE.Vector3(-1, 1.31, -1.5)
    const bearing = Math.atan2(1, 1.5 + 0.16)
    for (let f = 0; f < 240; f += 1) stepAvatarLook(state, input({ time: f / 60, target: side, animYaw: bearing }), out)
    expect(Math.abs(totalYaw(out))).toBeLessThan(0.01)
  })

  it('keeps the whole head turn in a human range', () => {
    const state = createAvatarLookState(0.7)
    const out = createAvatarLookOffsets()
    const behind = new THREE.Vector3(-3, 1.31, 0.5)
    for (let f = 0; f < 300; f += 1) stepAvatarLook(state, input({ time: f / 60, target: behind, animYaw: 0.4 }), out)
    expect(totalYaw(out) + 0.4).toBeLessThanOrEqual(LOOK_MAX_TOTAL_YAW + 1e-3)
  })

  it('eases out when disabled instead of popping', () => {
    const state = createAvatarLookState(0.5)
    const out = createAvatarLookOffsets()
    const side = new THREE.Vector3(-1, 1.31, -1.5)
    for (let f = 0; f < 120; f += 1) stepAvatarLook(state, input({ time: f / 60, target: side }), out)
    const before = totalYaw(out)
    stepAvatarLook(state, input({ time: 2, target: side, enabled: false }), out)
    expect(totalYaw(out)).toBeGreaterThan(before * 0.9)
    for (let f = 1; f < 120; f += 1) stepAvatarLook(state, input({ time: 2 + f / 60, target: side, enabled: false }), out)
    expect(Math.abs(totalYaw(out))).toBeLessThan(0.01)
  })
})
