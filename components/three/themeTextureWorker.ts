/**
 * Web worker: runs the per-pixel PBR bakes of the table themes (wall paneling,
 * concrete floor, ceiling, rug, trim: about a second each on a 1024 map) off
 * the main thread and hands the pixels back as transferable buffers. Started
 * by themeTextureWorkerClient.ts; the page falls back to baking on the main
 * thread if this worker cannot start or does not answer. A bake done once is
 * kept in IndexedDB (themeTextureWorkerCache.ts) and read back on later visits.
 *
 * It also computes the table's own maps (felt fibre, rail leather, table
 * wood, chair tufting: sceneTexturePixels.ts, about 0.8 s in all), which every
 * theme draws. Those are not cached: a fresh compute here is cheaper than
 * reading 20 MB back out of IndexedDB.
 */
import { bakeHandOcclusion } from './handOcclusion'
import { computeNamedPbrPixels, heightToNormal, namedPbrPixelCount, namedPbrRecipeSignature, type BakedPbrPixels } from './themeTexturePbr'
import { pbrCacheVersion, readCachedBake, writeCachedBake } from './themeTextureWorkerCache'
import { computeScenePixels } from './sceneTexturePixels'

interface BakeRequest {
  id: number
  key: string
  /** 'scene': a map of sceneTexturePixels.ts (one RGBA buffer back). Default: a theme PBR recipe. */
  kind?: 'pbr' | 'scene' | 'hand-ao' | 'relief-normal'
  job?:
    | { kind: 'hand-ao'; position: Float32Array; normal: Float32Array; index: ArrayLike<number> }
    | { kind: 'relief-normal'; relief: Float32Array; width: number; height: number; strength: number }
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
  const { id, key, kind, job } = event.data
  if (job) {
    try {
      const out = job.kind === 'hand-ao'
        ? bakeHandOcclusion(job.position, job.normal, job.index)
        : heightToNormal(job.relief, job.width, job.height, job.strength)
      const buffer = out.buffer as ArrayBuffer
      scope.postMessage({ id, pixels: buffer }, [buffer])
    } catch (error) {
      scope.postMessage({ id, error: String(error) })
    }
    return
  }
  if (kind === 'scene') {
    try {
      const pixels = computeScenePixels(key)
      if (!pixels) {
        scope.postMessage({ id, error: `unknown scene map '${key}'` })
        return
      }
      const buffer = pixels.buffer as ArrayBuffer
      scope.postMessage({ id, pixels: buffer }, [buffer])
    } catch (error) {
      scope.postMessage({ id, error: String(error) })
    }
    return
  }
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
