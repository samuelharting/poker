/**
 * Up-front guess of how much 3D a device can carry, so weak machines START on
 * a low tier instead of stuttering for the half minute the frame budget needs
 * to walk down. The frame budget still moves either way afterwards; this only
 * picks the first rung (AdaptiveFrameBudget; the rung that held last visit wins
 * over the guess).
 *
 * Signals, each one point:
 * - few cores (navigator.hardwareConcurrency <= 4),
 * - little memory (navigator.deviceMemory <= 4 GB),
 * - ChromeOS or a phone / tablet.
 * An old or low-end GPU by its renderer string (Intel HD / UHD before Iris Xe
 * and Arc, Mali, older Adreno, PowerVR, Chromebook-class parts) is two: it has
 * a tenth of the pixel power of a current laptop's, so it always starts on the
 * baked room (tier 2).
 * Hard "potato" signals go straight to tier 3: a software renderer
 * (SwiftShader, llvmpipe, Basic Render), 2 cores or fewer, 2 GB or less.
 *
 * Strong machines score 0 and start at the top. Current integrated graphics
 * (Iris Xe, Arc in a laptop, Radeon Graphics) are not weak, but they start a
 * step or a tier down and climb within seconds if they can (getStartRung).
 */

/** 0 = everything ... 3 = potato (see RenderQuality in sceneLighting.ts). */
export type DeviceTier = 0 | 1 | 2 | 3

export interface DeviceHints {
  cores?: number
  /** GB, as navigator.deviceMemory reports it (capped at 8 by browsers). */
  memory?: number
  renderer?: string
  userAgent?: string
  coarsePointer?: boolean
}

const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i
/**
 * Weak GPUs. Intel: HD Graphics (any number) and UHD Graphics (6xx / 7xx,
 * "UHD Graphics" alone) but not Iris Xe or Arc. Mobile parts: Mali, PowerVR,
 * Adreno below 600, VideoCore. AMD: old Radeon R2-R5 APUs.
 */
const WEAK_GPU = /\bHD Graphics\b|\bUHD Graphics\b(?!.*\bXe\b)|Mali-|PowerVR|Adreno \(TM\) [1-5]\d\d\b|VideoCore|Radeon\(TM\) R[2-5]\b|GeForce (?:9|[1-3]\d\d)M?\b|Iris(?:\(TM\))? (?:Graphics )?[56]\d\d\b/i

/** Good integrated graphics: the full look, but not at full resolution. */
const LAPTOP_GPU = /\bArc\(TM\) (?:\d+V? )?(?:Graphics|GPU)|\bArc\(TM\) 1[34]0/i
/** Older or smaller integrated graphics: a tier down from the top. */
const SMALL_GPU = /Iris(?:\(R\))? Xe|\bXe Graphics|Radeon(?:\(TM\)|\(R\)|™)?(?: RX)? (?:Vega )?(?:\d+ )?Graphics|Radeon(?:\(TM\))? Vega|GeForce MX\d|GeForce GTX (?:9|10[0-5])\d/i

/** The GPU's name as the browser gives it ('' when it does not). */
export function gpuName(gl?: WebGLRenderingContext | WebGL2RenderingContext | null): string {
  return readDeviceHints(gl).renderer ?? ''
}

export function readDeviceHints(gl?: WebGLRenderingContext | WebGL2RenderingContext | null): DeviceHints {
  const hints: DeviceHints = {}
  if (typeof navigator !== 'undefined') {
    hints.cores = navigator.hardwareConcurrency
    hints.memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    hints.userAgent = navigator.userAgent
  }
  if (typeof matchMedia === 'function') {
    try {
      hints.coarsePointer = matchMedia('(hover: none) and (pointer: coarse)').matches
    } catch {
      // Old engines: no media queries from script.
    }
  }
  if (gl) {
    try {
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      hints.renderer = String((info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? '')
    } catch {
      // Unknown GPU: judged on the other signals.
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    // Dev and probes: window.__pokerDeviceHints = { cores, memory, renderer, ... } fakes a device.
    const fake = (globalThis as { __pokerDeviceHints?: DeviceHints }).__pokerDeviceHints
    if (fake) Object.assign(hints, fake)
  }
  return hints
}

/** The tier a device starts on from its hints (pure; see the module comment). */
export function guessDeviceTier(hints: DeviceHints): DeviceTier {
  const cores = hints.cores ?? 8
  const memory = hints.memory ?? 8
  const renderer = hints.renderer ?? ''
  const ua = hints.userAgent ?? ''
  if (SOFTWARE_GPU.test(renderer) || (cores > 0 && cores <= 2) || (memory > 0 && memory <= 2)) return 3
  let points = 0
  if (cores > 0 && cores <= 4) points += 1
  if (memory > 0 && memory <= 4) points += 1
  if (WEAK_GPU.test(renderer)) points += 2
  if (/\bCrOS\b|Android|iPhone|iPad|Mobi/i.test(ua) || hints.coarsePointer) points += 1
  return points >= 3 ? 3 : points === 2 ? 2 : points === 1 ? 1 : 0
}

/** The rung (qualityLadder.ts) a device starts on from its hints. */
export function guessStartRung(hints: DeviceHints): { level: DeviceTier; fine: number } {
  const level = guessDeviceTier(hints)
  if (level > 0) return { level, fine: 0 }
  const renderer = hints.renderer ?? ''
  if (LAPTOP_GPU.test(renderer)) return { level: 0, fine: 2 }
  if (SMALL_GPU.test(renderer)) return { level: 1, fine: 0 }
  return { level: 0, fine: 0 }
}

export function getStartRung(gl?: WebGLRenderingContext | WebGL2RenderingContext | null): { level: DeviceTier; fine: number } {
  return lowEndWorkOff() ? { level: 0, fine: 0 } : guessStartRung(readDeviceHints(gl))
}

/**
 * Dev A/B switch: window.__pokerLowEndOff = true (before the room loads) turns
 * the low-end work off (start tier, 30 fps cap, slower low-tier shadow
 * refresh, half-rate idle avatars), to measure old against new in one session.
 */
export function lowEndWorkOff(): boolean {
  return process.env.NODE_ENV !== 'production' && Boolean((globalThis as { __pokerLowEndOff?: boolean }).__pokerLowEndOff)
}

let cached: DeviceTier | null = null
/** guessDeviceTier on this device (read once per page). */
export function getDeviceTier(gl?: WebGLRenderingContext | WebGL2RenderingContext | null): DeviceTier {
  if (lowEndWorkOff()) return 0
  if (cached === null || (gl && process.env.NODE_ENV !== 'production')) cached = guessDeviceTier(readDeviceHints(gl))
  return cached
}
