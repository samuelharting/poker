import { describe, expect, it } from 'vitest'
import { QualityChangeGate, getAmbientOcclusionScale } from '@/components/three/sceneLighting'

describe('contact-shadow buffer', () => {
  it('scales with the step it is asked for', () => {
    expect(getAmbientOcclusionScale(1280, 720, 1, 0.8)).toBeCloseTo(getAmbientOcclusionScale(1280, 720, 1) * 0.8)
  })
})

describe('quality change gate', () => {
  it('holds a change while the table is moving and applies it once it is still', () => {
    const gate = new QualityChangeGate(14)
    expect(gate.release(0, false)).toBe(false)
    gate.request(10)
    expect(gate.release(10.1, true)).toBe(false)
    expect(gate.release(12, true)).toBe(false)
    expect(gate.pending).toBe(true)
    expect(gate.release(12.5, false)).toBe(true)
    expect(gate.pending).toBe(false)
    expect(gate.release(12.6, false)).toBe(false)
  })

  it('does not wait for ever', () => {
    const gate = new QualityChangeGate(14)
    gate.request(10)
    expect(gate.release(23.9, true)).toBe(false)
    expect(gate.release(24.1, true)).toBe(true)
  })

  it('lets a whole-tier change wait longer than a small step', () => {
    const gate = new QualityChangeGate(14)
    gate.request(10)
    expect(gate.release(24.1, true, 45)).toBe(false)
    expect(gate.release(54.9, true, 45)).toBe(false)
    expect(gate.release(40, false, 45)).toBe(true)
    gate.request(100)
    expect(gate.release(145.1, true, 45)).toBe(true)
  })
})
