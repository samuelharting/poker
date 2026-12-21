/**
 * Baked PBR pixels kept in IndexedDB, so a returning player (or the room
 * after the home page, which bakes the same basement maps) skips the
 * per-pixel bakes: about two seconds of worker time that the first 3D frame
 * waits on. Used only from inside themeTextureWorker.ts, so reads, writes and
 * the copies they make never touch the main thread.
 *
 * One entry per recipe name, overwritten when its version changes. The version
 * is a hash of the worker's own script (every bake's code is in it, so any
 * change to a generator, a noise helper or a constant gives a new version, in
 * development too) plus the recipe's description, plus PBR_CACHE_VERSION as a
 * manual override. Every failure (no IndexedDB, private mode, quota, a corrupt
 * entry, the script not readable) just means baking as before.
 */
import type { BakedPbrPixels } from './themeTexturePbr'

/** Bump to throw away every cached bake (a change the automatic version cannot see). */
export const PBR_CACHE_VERSION = 1

const DB_NAME = 'poker-texture-bakes'
const STORE = 'pbr'

interface CachedBake {
  version: string
  length: number
  albedo: ArrayBuffer
  normal: ArrayBuffer
  /** One byte a pixel (the bake's grey RGBA, red channel only), or null. */
  roughness: ArrayBuffer | null
}

let opening: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  opening ??= new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null)
        return
      }
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

/** Small, stable string hash (FNV-1a), enough to tell two recipe versions apart. */
function hashString(text: string) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

let scriptHash: Promise<string | null> | null = null

/**
 * A hash of this worker's own script text (fetched once; the browser has it
 * cached from starting the worker). Null when it cannot be read: no caching then.
 */
function workerScriptHash(scriptUrl: string): Promise<string | null> {
  scriptHash ??= (async () => {
    try {
      if (!scriptUrl || typeof fetch !== 'function') return null
      const response = await fetch(scriptUrl, { cache: 'force-cache' })
      if (!response.ok) return null
      return hashString(await response.text())
    } catch {
      return null
    }
  })()
  return scriptHash
}

/** The version a bake of `key` is stored under (null: do not cache): changes whenever the code that bakes it may have. */
export async function pbrCacheVersion(key: string, recipeSignature: string, scriptUrl: string): Promise<string | null> {
  const script = await workerScriptHash(scriptUrl)
  if (!script) return null
  return `${PBR_CACHE_VERSION}:${script}:${hashString(`${key}\n${recipeSignature}`)}`
}

/** The cached pixels for `key` at `version`, or null (missing, stale or unreadable). */
export async function readCachedBake(key: string, version: string, pixelCount: number): Promise<BakedPbrPixels | null> {
  const db = await openDb()
  if (!db) return null
  const entry = await new Promise<CachedBake | null>(resolve => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      request.onsuccess = () => resolve((request.result as CachedBake | undefined) ?? null)
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  if (!entry || entry.version !== version || entry.length !== pixelCount) return null
  if (entry.albedo?.byteLength !== pixelCount * 4 || !entry.normal?.byteLength) return null
  let roughness: Uint8ClampedArray | null = null
  if (entry.roughness) {
    // The maps of one bake may differ in size (PbrRecipe.half); the version covers a change of size.
    const grey = new Uint8Array(entry.roughness)
    roughness = new Uint8ClampedArray(grey.length * 4)
    for (let index = 0; index < grey.length; index += 1) {
      const value = grey[index]!
      const offset = index * 4
      roughness[offset] = value
      roughness[offset + 1] = value
      roughness[offset + 2] = value
      roughness[offset + 3] = 255
    }
  }
  return { albedo: new Uint8ClampedArray(entry.albedo), normal: new Uint8ClampedArray(entry.normal), roughness }
}

/**
 * Stores a fresh bake. The pixels are copied synchronously, before the first
 * await, so the caller may transfer the buffers as soon as this is called.
 */
export async function writeCachedBake(key: string, version: string, pixels: BakedPbrPixels) {
  // Copy now, before the caller transfers the buffers away.
  const pixelCount = pixels.albedo.length / 4
  let roughness: ArrayBuffer | null = null
  if (pixels.roughness) {
    const grey = new Uint8Array(pixels.roughness.length / 4)
    for (let index = 0; index < grey.length; index += 1) grey[index] = pixels.roughness[index * 4]!
    roughness = grey.buffer
  }
  const entry: CachedBake = {
    version,
    length: pixelCount,
    albedo: pixels.albedo.slice().buffer as ArrayBuffer,
    normal: pixels.normal.slice().buffer as ArrayBuffer,
    roughness,
  }
  const db = await openDb()
  if (!db) return
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(entry, key)
  } catch {
    // Quota or a closed database: the next visit bakes again.
  }
}
