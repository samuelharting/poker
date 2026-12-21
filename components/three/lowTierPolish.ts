import type { PostFx } from './sceneLighting'

/**
 * Keeps the low tiers crisp. Tiers 2 and 3 run without bloom, vignette and
 * lens, but the two passes that hide a low resolution stay: FXAA (jagged card,
 * rail and chair edges are what a small buffer shows first) and the sharpen in
 * the output pass, stronger the more the picture is stretched. Both are one
 * cheap full-screen step at the small size, and both programs are the ones tier
 * 1 uses, so nothing links.
 *
 * Call after the post chain's own setSize / setEffectsEnabled (they reset both).
 */
export const LOW_TIER_SHARPEN = 0.75

export function applyLowTierPolish(postFx: Pick<PostFx, 'fxaa' | 'composer'> | null | undefined, quality: number) {
  if (!postFx || quality < 2) return
  postFx.fxaa.enabled = true
  for (const pass of postFx.composer.passes) {
    const amount = (pass as { uniforms?: Record<string, { value: unknown }> }).uniforms?.sharpenAmount
    if (amount) amount.value = LOW_TIER_SHARPEN
  }
}
