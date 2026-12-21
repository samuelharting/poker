import type { RenderQuality } from './sceneLighting'

/**
 * The picture settings the frame budget (adaptiveFrameBudget.ts) picks from,
 * best looking first. Every step is cheap to change: buffer sizes, sample
 * counts and refresh rates. No step links a shader program.
 *
 * Resolution is worked out from PIXELS, not from the device pixel ratio alone:
 * a 4K laptop at 200% and a 4K monitor at 100% draw the same room, so they get
 * the same drawing buffer (the HUD, plates and cards on top are DOM and stay at
 * the screen's own resolution).
 */
export interface QualityRung {
  /** RenderQuality tier (sceneLighting.ts): which passes, shadow map size and far detail are on. */
  level: RenderQuality
  /** Step inside the tier, 0 = the tier at its best; -1 is the full-resolution boost over 0.0. */
  fine: number
  /** MSAA samples on the scene target (tier 0 only; the others run FXAA). */
  msaa: number
  /** Scale on the contact-shadow (AO) buffer (tier 0 only). */
  ao: number
  /** Scale on the tier's own pixel ratio. */
  scale: number
  /** Key shadow refreshes per second. */
  shadowHz: number
}

export const QUALITY_LADDER: readonly QualityRung[] = [
  { level: 0, fine: -1, msaa: 4, ao: 1, scale: 1, shadowHz: 30 },
  { level: 0, fine: 0, msaa: 4, ao: 1, scale: 1, shadowHz: 30 },
  { level: 0, fine: 1, msaa: 2, ao: 1, scale: 1, shadowHz: 30 },
  { level: 0, fine: 2, msaa: 2, ao: 0.8, scale: 0.93, shadowHz: 30 },
  { level: 0, fine: 3, msaa: 2, ao: 0.65, scale: 0.86, shadowHz: 24 },
  { level: 0, fine: 4, msaa: 2, ao: 0.55, scale: 0.79, shadowHz: 20 },
  { level: 1, fine: 0, msaa: 0, ao: 1, scale: 1, shadowHz: 20 },
  { level: 1, fine: 1, msaa: 0, ao: 1, scale: 0.9, shadowHz: 20 },
  { level: 1, fine: 2, msaa: 0, ao: 1, scale: 0.8, shadowHz: 15 },
  { level: 2, fine: 0, msaa: 0, ao: 1, scale: 1, shadowHz: 15 },
  { level: 2, fine: 1, msaa: 0, ao: 1, scale: 0.88, shadowHz: 15 },
  { level: 2, fine: 2, msaa: 0, ao: 1, scale: 0.78, shadowHz: 12 },
  { level: 3, fine: 0, msaa: 0, ao: 1, scale: 0.86, shadowHz: 8 },
  { level: 3, fine: 1, msaa: 0, ao: 1, scale: 0.74, shadowHz: 8 },
  { level: 3, fine: 2, msaa: 0, ao: 1, scale: 0.63, shadowHz: 8 },
  { level: 3, fine: 3, msaa: 0, ao: 1, scale: 0.53, shadowHz: 6 },
]

/** The rung for a tier and a step in it; a step the tier does not have gives its nearest one. */
export function findRung(level: number, fine: number): number {
  let best = 0
  let distance = Number.POSITIVE_INFINITY
  QUALITY_LADDER.forEach((rung, index) => {
    const away = Math.abs(rung.level - level) * 100 + Math.abs(rung.fine - fine)
    if (away < distance) {
      distance = away
      best = index
    }
  })
  return best
}

/** The canvas host in CSS pixels, and the screen's device pixel ratio. */
export interface QualityView {
  width: number
  height: number
  dpr: number
}

/** Per tier: the most pixels drawn, the highest pixel ratio, and the fewest pixels a scale may go down to. */
const TIER_PIXELS: Record<RenderQuality, { max: number; ratio: number; min: number }> = {
  0: { max: 2560 * 1440, ratio: 1.5, min: 700_000 },
  1: { max: 1920 * 1200, ratio: 1.25, min: 640_000 },
  2: { max: 1920 * 1080, ratio: 1.25, min: 480_000 },
  3: { max: 1920 * 1080, ratio: 1.25, min: 330_000 },
}
/** The boost never draws more than a 4K frame, and never above 2x. */
const BOOST_MAX_PIXELS = 3840 * 2160
const BOOST_MAX_RATIO = 2

/** The renderer pixel ratio a rung draws `view` at. Never NaN or 0. */
export function rungPixelRatio(rung: QualityRung, view: QualityView): number {
  const dpr = Number.isFinite(view.dpr) && view.dpr > 0 ? view.dpr : 1
  const area = Number.isFinite(view.width * view.height) ? Math.max(1, view.width * view.height) : 1
  const tier = TIER_PIXELS[rung.level]
  const base = Math.min(Math.max(dpr, 0.5), tier.ratio, Math.sqrt(tier.max / area))
  if (rung.fine < 0) return Math.max(base, Math.min(dpr, BOOST_MAX_RATIO, Math.sqrt(BOOST_MAX_PIXELS / area)))
  return Math.max(Math.min(base, Math.sqrt(tier.min / area)), base * rung.scale)
}

/** Whether the boost rung draws noticeably more than 0.0 on this screen. */
export function boostUseful(view: QualityView): boolean {
  return rungPixelRatio(QUALITY_LADDER[0]!, view) > rungPixelRatio(QUALITY_LADDER[1]!, view) * 1.08
}

/**
 * What a rung costs the GPU against the others (milliseconds on the Intel Arc
 * laptop the table was measured on; only the ratios matter).
 */
export function rungGpuCost(rung: QualityRung, view: QualityView, baked = false): number {
  const ratio = rungPixelRatio(rung, view)
  const megapixels = (view.width * view.height * ratio * ratio) / 1e6
  const tier = (baked ? GPU_COST_BAKED : GPU_COST)[rung.level]
  const msaa = rung.msaa >= 4 ? GPU_MSAA4 : rung.msaa >= 2 ? GPU_MSAA2 : 0
  const ao = rung.level === 0 ? GPU_AO * Math.min(1.3, megapixels) * rung.ao * rung.ao : 0
  return tier.fixed + (tier.perMegapixel + msaa) * megapixels + ao
}
const GPU_COST: Record<RenderQuality, { fixed: number; perMegapixel: number }> = {
  0: { fixed: 6.5, perMegapixel: 3.2 },
  1: { fixed: 6, perMegapixel: 3 },
  2: { fixed: 5.8, perMegapixel: 1.2 },
  3: { fixed: 5.4, perMegapixel: 1.1 },
}
/** With the baked room (bakedRoom.ts) most of the picture has no light loop and the shadow pass is gone. */
const GPU_COST_BAKED: typeof GPU_COST = {
  0: { fixed: 2.2, perMegapixel: 1.9 },
  1: { fixed: 2.2, perMegapixel: 1.6 },
  2: { fixed: 1.8, perMegapixel: 0.55 },
  3: { fixed: 1.7, perMegapixel: 0.5 },
}
const GPU_MSAA4 = 2
const GPU_MSAA2 = 0.7
const GPU_AO = 1.5

/** What a rung costs the main thread against tier 0 (draw calls: the AO pass draws the room twice, a shadow refresh the table). */
export function rungCpuCost(rung: QualityRung): number {
  const tier = rung.level === 0 ? 0.88 : rung.level === 1 ? 0.78 : rung.level === 2 ? 0.7 : 0.62
  return tier + (rung.shadowHz / 30) * 0.12
}
