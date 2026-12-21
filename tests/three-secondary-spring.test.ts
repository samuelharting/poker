import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  applySpringStep,
  createSpringStep,
  createSupportTracker,
  createSwingState,
  springStep,
  stepSwing,
  trackSupport,
  type SwingTuning,
} from '@/components/three/secondarySpring'
import { createJewelrySwing, isJewelrySwingAtRest, restJewelrySwing, updateJewelrySwing } from '@/components/three/jewelrySwing'

/**
 * Secondary motion (chains, pendants, chip stacks, cards): one damped spring stepped in closed form.
 * It must look the same at any frame rate, never blow up on a long frame or a teleport, and come to
 * a dead stop (exactly its rest pose) instead of buzzing forever.
 */

const FPS = [20, 30, 60, 144] as const

const CHAIN: SwingTuning = {
  omega: 8,
  zeta: 0.34,
  outMax: 0.12,
  outMin: 0,
  sideMax: 0.045,
  bounce: 0.2,
  hang: 0.7,
  hangDeadZone: 0.12,
}

/** A lean in: the support eases forward 0.12 units over 0.35 s, holds, then eases back at 1.2 s. */
function leanPath(t: number): number {
  const ease = (x: number) => {
    const c = Math.min(1, Math.max(0, x))
    return c * c * (3 - 2 * c)
  }
  return 0.12 * ease(t / 0.35) - 0.12 * ease((t - 1.2) / 0.3)
}

/** Runs a swing on the lean path at `fps` and samples its out angle every 10 ms of game time. */
function runSwing(fps: number, seconds: number, tuning = CHAIN, reach = 0.6) {
  const state = createSwingState()
  const tracker = createSupportTracker()
  const samples: number[] = []
  const dt = 1 / fps
  let t = 0
  let nextSample = 0
  let peak = 0
  // Sample by linear interpolation between frames so every rate is compared at the same instants.
  let prevT = 0
  let prevOut = 0
  while (t < seconds - 1e-9) {
    t += dt
    trackSupport(tracker, 0, 0, leanPath(t), dt, 50)
    // The support moves along +z (forward): the swing is thrown back (into the chest) when it
    // starts and out when it stops.
    const kickOut = -tracker.dvz / reach
    stepSwing(state, tuning, dt, kickOut, 0, 0, 0)
    peak = Math.max(peak, Math.abs(state.out))
    while (nextSample <= t + 1e-9) {
      const k = (nextSample - prevT) / (t - prevT)
      samples.push(prevOut + (state.out - prevOut) * k)
      nextSample += 0.01
    }
    prevT = t
    prevOut = state.out
  }
  return { state, samples, peak }
}

describe('secondary spring', () => {
  it('steps exactly: one long frame lands where many short ones do', () => {
    for (const zeta of [0, 0.2, 0.5, 0.999, 1, 1.5]) {
      const one = createSpringStep()
      const small = createSpringStep()
      springStep(9, zeta, 0.2, one)
      springStep(9, zeta, 0.2 / 40, small)
      const a = { x: 1, v: -3 }
      const b = { x: 1, v: -3 }
      applySpringStep(a, 0, one)
      for (let i = 0; i < 40; i += 1) applySpringStep(b, 0, small)
      expect(a.x).toBeCloseTo(b.x, 9)
      expect(a.v).toBeCloseTo(b.v, 8)
    }
  })

  it('never gains energy, whatever the frame time', () => {
    for (const dt of [1 / 144, 1 / 60, 1 / 30, 1 / 20, 0.25, 1, 5]) {
      for (const zeta of [0.05, 0.34, 1, 2]) {
        const omega = 30
        const step = springStep(omega, zeta, dt, createSpringStep())
        const s = { x: 0.3, v: 4 }
        let energy = s.x * s.x * omega * omega + s.v * s.v
        for (let i = 0; i < 400; i += 1) {
          applySpringStep(s, 0, step)
          const next = s.x * s.x * omega * omega + s.v * s.v
          expect(Number.isFinite(next)).toBe(true)
          expect(next).toBeLessThanOrEqual(energy * (1 + 1e-9) + 1e-12)
          energy = next
        }
      }
    }
  })

  it('a chain swings the same at 20, 30, 60 and 144 fps', () => {
    const reference = runSwing(144, 3)
    // It visibly swings out (and stays inside its cap)...
    expect(reference.peak).toBeGreaterThan(0.02)
    expect(reference.peak).toBeLessThanOrEqual(CHAIN.outMax + 1e-12)
    for (const fps of FPS) {
      const run = runSwing(fps, 3)
      expect(run.peak).toBeLessThanOrEqual(CHAIN.outMax + 1e-12)
      // ...and its peak and its whole curve match the 144 fps run within a few hundredths of a radian.
      expect(Math.abs(run.peak - reference.peak)).toBeLessThan(0.25 * reference.peak)
      let worst = 0
      for (let i = 0; i < Math.min(run.samples.length, reference.samples.length); i += 1) {
        worst = Math.max(worst, Math.abs(run.samples[i]! - reference.samples[i]!))
      }
      expect(worst).toBeLessThan(0.02)
    }
  })

  it('settles to an exact rest, then stays asleep', () => {
    for (const fps of FPS) {
      const run = runSwing(fps, 4.5)
      expect(run.state.asleep).toBe(true)
      expect(run.state.out).toBe(0)
      expect(run.state.outV).toBe(0)
      expect(run.state.side).toBe(0)
    }
  })

  it('a long frame, a teleport and a NaN never throw it', () => {
    const state = createSwingState()
    const tracker = createSupportTracker()
    // Primes on the first frame: no kick.
    expect(trackSupport(tracker, 0, 0, 0, 1 / 60, 5)).toBe(false)
    // A 0.25 s frame is tracked and stepped exactly.
    expect(trackSupport(tracker, 0, 0, 0.3, 0.25, 5)).toBe(true)
    stepSwing(state, CHAIN, 0.25, -tracker.dvz / 0.6, 0, 0, 0)
    expect(Number.isFinite(state.out)).toBe(true)
    expect(state.out).toBeLessThanOrEqual(CHAIN.outMax)
    expect(state.out).toBeGreaterThanOrEqual(CHAIN.outMin)
    // A seat jump (40 units in a frame) is a teleport: no kick at all.
    expect(trackSupport(tracker, 40, 0, 0, 1 / 60, 5)).toBe(false)
    expect(tracker.dvx).toBe(0)
    // A gap (a background tab) re-primes rather than throwing the swing by the whole gap.
    expect(trackSupport(tracker, 41, 0, 0, 3, 5)).toBe(false)
    // A NaN goal or kick cannot poison it.
    stepSwing(state, CHAIN, 1 / 60, Number.NaN, 0, 0, 0)
    expect(state.out).toBe(0)
    expect(state.outV).toBe(0)
    stepSwing(state, CHAIN, 1 / 60, 0, 0, 0, 0)
    expect(Number.isFinite(state.out + state.side)).toBe(true)
  })

  it('lies on the chest: it can lift off, never sink in', () => {
    const state = createSwingState()
    // Thrown hard into the chest.
    for (let i = 0; i < 120; i += 1) {
      stepSwing(state, CHAIN, 1 / 60, i === 0 ? -6 : 0, i === 0 ? 3 : 0, 0, 0)
      expect(state.out).toBeGreaterThanOrEqual(0)
      expect(Math.abs(state.side)).toBeLessThanOrEqual(CHAIN.sideMax)
    }
  })
})

describe('jewelry swing on a moving body', () => {
  function rig() {
    const body = new THREE.Group()
    const chest = new THREE.Group()
    chest.position.set(0, 1.2, 0)
    chest.scale.setScalar(100)
    body.add(chest)
    const pivot = new THREE.Group()
    pivot.position.set(0, 0, -0.0005)
    chest.add(pivot)
    const swing = createJewelrySwing(
      pivot,
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, -0.0012, 0.0008),
      0.007,
      CHAIN
    )
    return { body, chest, pivot, swing }
  }

  it('lags a lean in, swings off the chest when the lean stops, and comes back to its modelled pose', () => {
    for (const fps of FPS) {
      const { body, pivot, swing } = rig()
      let maxAngle = 0
      let t = 0
      while (t < 5) {
        t += 1 / fps
        body.position.z = leanPath(t) * 3
        body.updateMatrixWorld(true)
        updateJewelrySwing(swing, t)
        pivot.updateMatrix()
        maxAngle = Math.max(maxAngle, 2 * Math.acos(Math.min(1, Math.abs(pivot.quaternion.w))))
      }
      expect(maxAngle).toBeGreaterThan(0.01)
      expect(maxAngle).toBeLessThanOrEqual(CHAIN.outMax + CHAIN.sideMax + 1e-6)
      expect(swing.state.asleep).toBe(true)
      expect(isJewelrySwingAtRest(swing) || 2 * Math.acos(Math.min(1, Math.abs(pivot.quaternion.w))) < 1e-3).toBe(true)
    }
  })

  it('hangs off the chest only when the body tips forward past its dead zone', () => {
    const { chest, swing } = rig()
    // The chain rests about 47 degrees forward of the hinge, on the slope of the chest. Tipped
    // forward 40 degrees it still lies on the chest; at 75 it falls off it.
    chest.rotation.x = 0.7
    let t = 0
    for (let i = 0; i < 400; i += 1) {
      t += 1 / 60
      chest.parent!.updateMatrixWorld(true)
      updateJewelrySwing(swing, t)
    }
    expect(swing.state.out).toBe(0)
    chest.rotation.x = 1.3
    for (let i = 0; i < 400; i += 1) {
      t += 1 / 60
      chest.parent!.updateMatrixWorld(true)
      updateJewelrySwing(swing, t)
    }
    expect(swing.state.out).toBeGreaterThan(0.02)
    chest.rotation.x = 0
    for (let i = 0; i < 600; i += 1) {
      t += 1 / 60
      chest.parent!.updateMatrixWorld(true)
      updateJewelrySwing(swing, t)
    }
    expect(swing.state.out).toBe(0)
    restJewelrySwing(swing)
    expect(isJewelrySwingAtRest(swing)).toBe(true)
  })
})
