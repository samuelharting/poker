import { rememberedLevel } from './adaptiveFrameBudget'
import { getDeviceTier, type DeviceTier } from './deviceTier'

/**
 * Low-poly players (LOD1) for weak devices.
 *
 * Each realistic player has a `<name>-lod1.glb` beside the full one
 * (scripts/blender/build-avatar-lods.mjs): Body at 34-37% of its triangles
 * (cloth cut hardest; hands, fingers and collar about 55-60%), the Head with
 * its face shapes and the Hair cards untouched, the SAME skeleton, mesh and
 * material names, and every texture at half the full player's size.
 *
 * The choice is made once per page, from the device's START tier (deviceTier.ts)
 * or the tier the frame budget ended on last visit, whichever is lower: tiers 2
 * and 3 get the LOD, tiers 0 and 1 the full body.
 * It is not swapped live when the frame budget moves later: a swap would rebuild
 * the seat (rig fit, style, bling, face) mid-hand.
 *
 * The hero's first-person hands always use the full mesh (firstPersonHands.ts
 * calls loadRocketboxSource without a LOD): they are seen close up.
 */
export const AVATAR_LOD_MIN_TIER: DeviceTier = 2

/** `/models/avatars/rocketbox/male-adult-04.glb` -> `/models/avatars/rocketbox/male-adult-04-lod1.glb`. */
export function avatarLodPath(path: string): string {
  return path.replace(/\.glb$/i, '-lod1.glb')
}

/** Whether a loaded model file is this person, in either detail. */
export function isAvatarFileOf(loadedPath: string, path: string): boolean {
  return loadedPath === path || loadedPath === avatarLodPath(path)
}

/** Whether a device starting on `tier` loads the low-poly players. */
export function avatarLodForTier(tier: DeviceTier): boolean {
  return tier >= AVATAR_LOD_MIN_TIER
}

let chosen: boolean | null = null

/**
 * The LOD choice for this page. Dev A/B: window.__pokerAvatarLod = true / false
 * (set before the room loads) forces it either way.
 */
export function avatarLodWanted(): boolean {
  if (process.env.NODE_ENV !== 'production') {
    const forced = (globalThis as { __pokerAvatarLod?: boolean }).__pokerAvatarLod
    if (typeof forced === 'boolean') return forced
  }
  // Fixed on first ask: the budget may store another tier while people are still sitting down.
  chosen ??= avatarLodForTier(getDeviceTier()) || (rememberedLevel() ?? 0) >= AVATAR_LOD_MIN_TIER
  return chosen
}
