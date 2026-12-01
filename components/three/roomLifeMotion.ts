import * as THREE from 'three'

/**
 * Two bits of quiet life for the lounge that cost nothing to draw: the neon sign
 * buzzes and now and then stutters like a tired transformer, and the wall
 * sconces' shades flicker like a live flame (a slow breathing, quick shivers and
 * a rare guttering dip). Both only change a material's emissive intensity, so
 * there are no extra draw calls and nothing is allocated per frame.
 */

/** Seconds between neon stutters. */
export const NEON_CYCLE_SECONDS = 14.5

/**
 * Neon brightness multiplier: a faint hum plus a rare stutter (off, on, off,
 * nearly on, half, steady) in the first half second of each cycle.
 */
export function neonBuzz(time: number): number {
  const hum = 1 + 0.012 * Math.sin(time * 61) + 0.01 * Math.sin(time * 3.1)
  const local = (((time + 5) % NEON_CYCLE_SECONDS) + NEON_CYCLE_SECONDS) % NEON_CYCLE_SECONDS
  if (local >= 0.5) return hum
  const level = local < 0.07 ? 0.4 : local < 0.15 ? 1 : local < 0.24 ? 0.3 : local < 0.31 ? 0.92 : local < 0.42 ? 0.55 : 1
  return level * hum
}

/** Multiplier for one flame (`phase` keeps the sconces out of step with each other). */
export function flameFlicker(time: number, phase: number): number {
  const dip = Math.max(0, Math.sin(time * 0.37 + phase * 3)) ** 24
  return 1 + 0.05 * Math.sin(time * 6.3 + phase) + 0.035 * Math.sin(time * 17.1 + phase * 2.3) - 0.12 * dip
}

/** Pendulum period of the bulb on its cord (seconds). */
export const BULB_SWAY_PERIOD = 3.4
/** Typical swing at the bulb, world units (~4 mm at the table's scale). */
export const BULB_SWAY_AMPLITUDE = 0.022
/** Damping ratio: a nudge dies away over ~7 s. */
export const BULB_SWAY_DAMPING = 0.08
/** Seconds between the small random nudges (a draught, someone brushing the cord). */
export const BULB_NUDGE_MIN_SECONDS = 5
export const BULB_NUDGE_MAX_SECONDS = 11

/**
 * The bare bulb swinging very slightly on its cord: a lightly damped 2D
 * pendulum fed by a faint air drift and a small random nudge every few
 * seconds. `x`/`z` are the bulb's world offset; the cord pivots at the ceiling.
 * Deterministic (seeded), allocation-free, and still under reduced motion.
 */
export class BulbSway {
  x = 0
  z = 0
  private vx = 0
  private vz = 0
  private nextNudge = 2.5
  private seed: number

  constructor(seed = 0xb0b) {
    this.seed = seed >>> 0
  }

  private random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 0x100000000
  }

  update(time: number, delta: number, reducedMotion: boolean) {
    if (reducedMotion || !Number.isFinite(time) || !Number.isFinite(delta)) {
      this.x = 0
      this.z = 0
      this.vx = 0
      this.vz = 0
      return
    }
    const dt = Math.min(0.05, Math.max(0, delta))
    const omega = (Math.PI * 2) / BULB_SWAY_PERIOD
    const k = omega * omega
    const c = 2 * BULB_SWAY_DAMPING * omega
    const a = BULB_SWAY_AMPLITUDE
    // Air drift: well below resonance, so it moves the bulb by ~0.35 amplitude.
    const driveX = a * k * 0.35 * (Math.sin(time * 0.37) + 0.6 * Math.sin(time * 0.23 + 1.3))
    const driveZ = a * k * 0.3 * (Math.sin(time * 0.29 + 2.2) + 0.6 * Math.sin(time * 0.17 + 0.4))
    if (time >= this.nextNudge || this.nextNudge - time > BULB_NUDGE_MAX_SECONDS) {
      const angle = this.random() * Math.PI * 2
      const kick = a * omega * (0.35 + this.random() * 0.4)
      this.vx += Math.cos(angle) * kick
      this.vz += Math.sin(angle) * kick
      this.nextNudge = time + BULB_NUDGE_MIN_SECONDS + this.random() * (BULB_NUDGE_MAX_SECONDS - BULB_NUDGE_MIN_SECONDS)
    }
    // Semi-implicit Euler: stable at any frame rate up to the 50ms clamp.
    this.vx += (-k * this.x - c * this.vx + driveX) * dt
    this.vz += (-k * this.z - c * this.vz + driveZ) * dt
    this.x += this.vx * dt
    this.z += this.vz * dt
    const limit = a * 3
    if (!(Math.abs(this.x) <= limit) || !(Math.abs(this.z) <= limit)) {
      this.x = clampSigned(this.x, limit)
      this.z = clampSigned(this.z, limit)
      this.vx = 0
      this.vz = 0
    }
  }
}

function clampSigned(value: number, limit: number) {
  if (!Number.isFinite(value)) return 0
  return Math.max(-limit, Math.min(limit, value))
}

interface Flame {
  material: THREE.MeshStandardMaterial
  base: number
  phase: number
}

const flames = new WeakMap<THREE.Object3D, Flame[]>()

/** Finds the glowing sconce shades once per scene. */
function findFlames(scene: THREE.Object3D): Flame[] {
  const found: Flame[] = []
  let index = 0
  scene.traverse(object => {
    if (object.name !== 'art-deco-wall-sconce') return
    object.traverse(child => {
      const mesh = child as THREE.Mesh
      const material = mesh.isMesh && !Array.isArray(mesh.material) ? (mesh.material as THREE.MeshStandardMaterial) : null
      if (!material || !(material.emissiveIntensity > 0.5)) return
      found.push({ material, base: material.emissiveIntensity, phase: index * 1.7 + 0.3 })
    })
    index += 1
  })
  return found
}

/** Call once per frame; under reduced motion the flames hold steady. */
export function animateSconceFlames(scene: THREE.Object3D, time: number, reducedMotion: boolean) {
  let list = flames.get(scene)
  if (!list) {
    list = findFlames(scene)
    flames.set(scene, list)
  }
  for (let index = 0; index < list.length; index += 1) {
    const flame = list[index]!
    flame.material.emissiveIntensity = flame.base * (reducedMotion ? 1 : flameFlicker(time, flame.phase))
  }
}
