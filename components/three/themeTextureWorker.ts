/**
 * Web worker: runs the per-pixel PBR bakes of the table themes (wall paneling,
 * concrete floor, ceiling, rug, trim: about a second each on a 1024 map) off
 * the main thread and hands the pixels back as transferable buffers. Started
 * by themeTextureWorkerClient.ts; the page falls back to baking on the main
 * thread if this worker cannot start or does not answer. A bake done once is
 * kept in IndexedDB (themeTextureWorkerCache.ts) and read back on later visits.
 */
import { computeNamedPbrPixels, namedPbrPixelCount, namedPbrRecipeSignature, type BakedPbrPixels } from './themeTexturePbr'
import { pbrCacheVersion, readCachedBake, writeCachedBake } from './themeTextureWorkerCache'

interface BakeRequest {
  id: number
  key: string
}

/** The slice of the worker global this file uses (the project compiles against the DOM lib, not the worker one). */
interface BakeWorkerScope {
  onmessage: ((event: MessageEvent<BakeRequest>) => void) | null
  postMessage: (message: unknown, transfer?: Transferable[]) => void
}

const scope = self as unknown as BakeWorkerScope

/** A cached copy when there is one, else a fresh bake (stored for next time). */
async function bake(key: string): Promise<BakedPbrPixels | null> {
  const signature = namedPbrRecipeSignature(key)
  if (!signature) return null
  const version = await pbrCacheVersion(key, signature, String(self.location?.href ?? '')).catch(() => null)
  const cached = version ? await readCachedBake(key, version, namedPbrPixelCount(key)).catch(() => null) : null
  if (cached) return cached
  const pixels = computeNamedPbrPixels(key)
  if (pixels && version) void writeCachedBake(key, version, pixels).catch(() => {})
  return pixels
}

scope.onmessage = (event: MessageEvent<BakeRequest>) => {
  const { id, key } = event.data
  bake(key).then(pixels => {
    if (!pixels) {
      scope.postMessage({ id, error: `unknown bake '${key}'` })
      return
    }
    const albedo = pixels.albedo.buffer as ArrayBuffer
    const normal = pixels.normal.buffer as ArrayBuffer
    const roughness = pixels.roughness ? (pixels.roughness.buffer as ArrayBuffer) : null
    scope.postMessage({ id, albedo, normal, roughness }, roughness ? [albedo, normal, roughness] : [albedo, normal])
  }).catch(error => {
    scope.postMessage({ id, error: String(error) })
  })
}
