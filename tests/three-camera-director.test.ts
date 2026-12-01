import { describe, expect, it } from 'vitest'
import { CAMERA_DIRECTION, CameraDirector, getHandheldSway, HANDHELD_SWAY } from '@/components/three/cameraFraming'
import { BULB_SWAY_AMPLITUDE, BulbSway } from '@/components/three/roomLifeMotion'

const base = { delta: 1 / 60, enabled: true, heroTurn: false, heroPeeking: false, allIn: false, showdown: false, bigWin: false }

function run(director: CameraDirector, input: Partial<typeof base>, seconds: number) {
  for (let t = 0; t < seconds; t += 1 / 60) director.update({ ...base, ...input })
  return director
}

describe('seated camera director', () => {
  it('pushes in on an opponent all-in and eases back out', () => {
    const director = run(new CameraDirector(), { allIn: true }, 1)
    expect(director.allIn).toBe(1)
    run(director, {}, 3)
    expect(director.allIn).toBe(0)
  })

  it('never runs a cinematic beat during the hero decision', () => {
    const director = run(new CameraDirector(), { allIn: true, showdown: true, bigWin: true, heroTurn: true }, 2)
    expect(director.allIn).toBe(0)
    expect(director.showdown).toBe(0)
    expect(director.win).toBe(0)
    // ...but the hero glances down at their cards.
    expect(director.lookDown).toBeCloseTo(CAMERA_DIRECTION.turnLookDown, 5)
  })

  it('does nothing under reduced motion / chill / debug camera', () => {
    const director = run(new CameraDirector(), { enabled: false, allIn: true, heroPeeking: true }, 2)
    expect(director.allIn + director.showdown + director.win + director.lookDown).toBe(0)
  })
})

describe('handheld lens and bulb sway', () => {
  it('keeps the handheld tilt tiny and finite', () => {
    const out = { pitch: 0, yaw: 0, roll: 0 }
    for (let t = 0; t < 120; t += 0.37) {
      getHandheldSway(t, out)
      expect(Math.abs(out.pitch)).toBeLessThanOrEqual(HANDHELD_SWAY.pitch)
      expect(Math.abs(out.yaw)).toBeLessThanOrEqual(HANDHELD_SWAY.yaw)
      expect(Math.abs(out.roll)).toBeLessThanOrEqual(HANDHELD_SWAY.roll)
    }
    expect(getHandheldSway(Number.NaN, out)).toEqual({ pitch: 0, yaw: 0, roll: 0 })
  })

  it('sways the bulb a few millimetres, bounded, and holds still under reduced motion', () => {
    const sway = new BulbSway()
    let peak = 0
    for (let t = 0; t < 60; t += 1 / 60) {
      sway.update(t, 1 / 60, false)
      peak = Math.max(peak, Math.hypot(sway.x, sway.z))
    }
    expect(peak).toBeGreaterThan(BULB_SWAY_AMPLITUDE * 0.2)
    expect(peak).toBeLessThanOrEqual(BULB_SWAY_AMPLITUDE * 3 * Math.SQRT2)
    sway.update(61, 1 / 60, true)
    expect(sway.x).toBe(0)
    expect(sway.z).toBe(0)
  })
})
