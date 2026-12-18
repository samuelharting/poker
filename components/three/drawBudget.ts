import * as THREE from 'three'

/**
 * Draw-call budget helpers for the low tiers.
 *
 * Far detail: small pieces that do not read from the seated camera at the low
 * tiers' render scale (jewelry stones and temple arms, glint sparkles, the
 * board's and opponents' unbatched card contact shadows, the dog's blob
 * shadows, the halos round other players' embers and lighter flames).
 * They live on their own layer, and the room camera simply stops looking at
 * that layer from tier 2 down. Nothing about the objects themselves changes:
 * no material swap (no shader relink), and no fight with code that toggles
 * their `visible` per frame. The top tiers draw them exactly as before.
 *
 * Only for pieces that cast no shadow and are drawn by the room camera alone:
 * a shadow camera or an env bake never enables this layer.
 *
 * Layers already taken in the room: 3 (chip, chair and card batch proxies,
 * never drawn), 4 (smoke prop proxies), 30 (static backdrop capture), 31 (the
 * light cone while the air is on).
 */
export const FAR_DETAIL_LAYER = 6

/** Lowest tier (RenderQuality) that drops far detail. */
export const FAR_DETAIL_HIDDEN_FROM = 2

/** Moves `object` and every drawable under it onto the far-detail layer. */
export function markFarDetail(object: THREE.Object3D) {
  object.traverse(child => {
    child.layers.set(FAR_DETAIL_LAYER)
  })
  return object
}

/** True when the camera draws far detail. */
export function farDetailShown(camera: THREE.Camera) {
  return camera.layers.isEnabled(FAR_DETAIL_LAYER)
}

/** Shows far detail on tiers 0 and 1, hides it from tier 2 down. Returns true when it changed. */
export function applyFarDetail(camera: THREE.Camera, quality: number) {
  // Dev A/B: window.__pokerFarDetailAlways = true keeps far detail on every tier.
  const always = process.env.NODE_ENV !== 'production'
    && (globalThis as { __pokerFarDetailAlways?: boolean }).__pokerFarDetailAlways === true
  const show = always || quality < FAR_DETAIL_HIDDEN_FROM
  if (farDetailShown(camera) === show) return false
  if (show) camera.layers.enable(FAR_DETAIL_LAYER)
  else camera.layers.disable(FAR_DETAIL_LAYER)
  return true
}

