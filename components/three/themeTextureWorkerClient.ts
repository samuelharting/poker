/**
 * Main-thread side of themeTextureWorker.ts: a tiny pool of workers that bake
 * the themes' per-pixel PBR maps. Every failure mode (no Worker support, the
 * chunk failing to load, a bake throwing, no answer in time) resolves to null,
 * and the caller bakes on the main thread instead, exactly as before.
 */

import type { BakedPbrPixels } from './themeTexturePbr'

interface BakeReply {
  id: number
  /** A scene map's RGBA (kind 'scene'). */
  pixels?: ArrayBuffer
  albedo?: ArrayBuffer
  normal?: ArrayBuffer
  roughness?: ArrayBuffer | null
  error?: string
}

interface Waiting {
  resolve: (reply: BakeReply | null) => void
  timer: ReturnType<typeof setTimeout>
  worker: Worker
}

/** A bake that has not answered by now is redone on the main thread. */
const BAKE_TIMEOUT_MS = 20_000
/** Idle workers are let go (they hold the noise tables and their own copy of the code). */
const IDLE_SHUTDOWN_MS = 8_000
/** One 1024 map takes a worker about a second; the basement has five bakes, one worker each. */
const MAX_POOL_SIZE = 5
/** A bake started ahead of the room (prebakeBasementPbr) that nobody picked up is let go after this. */
const EARLY_BAKE_KEEP_MS = 90_000

/**
 * The basement's named bakes (PBR_RECIPES and the trim in themeTextures.ts),
 * biggest first. Spelled out here so this file stays free of the bake code.
 */
export const BASEMENT_PBR_KEYS = ['basement-paneling', 'basement-floor', 'basement-rug', 'basement-ceiling', 'basement-trim'] as const

/**
 * The table's own maps (SCENE_PIXEL_SIZES in sceneTexturePixels.ts), which
 * every theme draws, grouped by the field they share: a group goes to one
 * worker, so its field is computed once. Spelled out for the same reason.
 */
export const SCENE_PIXEL_GROUPS = [
  ['rail-hide-albedo', 'rail-hide-normal', 'rail-hide-roughness'],
  ['felt-fibre-normal', 'felt-fibre-data'],
  ['table-wood-albedo', 'table-wood-normal', 'table-wood-roughness'],
  ['tufted-hide-albedo', 'tufted-hide-normal'],
] as const

let pool: Worker[] | null = null
let unavailable = false
let nextId = 1
let nextWorker = 0
let idleTimer: ReturnType<typeof setTimeout> | null = null
const waiting = new Map<number, Waiting>()
/** Bakes started before anyone asked (prebakeBasementPbr), by name: the first ask takes the result. */
const early = new Map<string, Promise<BakedPbrPixels | null>>()
const earlyScene = new Map<string, Promise<Uint8ClampedArray | null>>()
/** Which worker a scene map group went to (its field is cached there). */
const groupWorker = new Map<string, Worker>()

function settle(id: number, reply: BakeReply | null) {
  const entry = waiting.get(id)
  if (!entry) return
  waiting.delete(id)
  clearTimeout(entry.timer)
  entry.resolve(reply && !reply.error ? reply : null)
  if (waiting.size === 0) scheduleShutdown()
}

function shutdown() {
  idleTimer = null
  if (waiting.size > 0 || !pool) return
  for (const worker of pool) worker.terminate()
  pool = null
  groupWorker.clear()
}

function scheduleShutdown() {
  if (idleTimer !== null) clearTimeout(idleTimer)
  idleTimer = setTimeout(shutdown, IDLE_SHUTDOWN_MS)
}

/** A worker died or could not start: everything it owed is baked on the main thread, and no more are tried. */
function giveUp(error: unknown) {
  unavailable = true
  console.warn('Texture bake worker unavailable; baking on the main thread.', error)
  for (const id of [...waiting.keys()]) settle(id, null)
  for (const worker of pool ?? []) worker.terminate()
  pool = null
  groupWorker.clear()
}

function startPool(): Worker[] | null {
  if (pool) return pool
  if (unavailable || typeof Worker === 'undefined') return null
  try {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
    // Leave cores for the page and for the driver, which is linking shaders at the same time.
    const size = Math.max(1, Math.min(MAX_POOL_SIZE, Math.floor(cores / 2) - 1))
    const workers: Worker[] = []
    for (let index = 0; index < size; index += 1) {
      // The URL must be spelled out here: the bundler finds the worker entry by this exact expression.
      const worker = new Worker(new URL('./themeTextureWorker.ts', import.meta.url), { name: 'poker-texture-bake' })
      worker.onmessage = (event: MessageEvent<BakeReply>) => settle(event.data.id, event.data)
      worker.onerror = event => {
        event.preventDefault?.()
        giveUp(event.message)
      }
      workers.push(worker)
    }
    pool = workers
    return pool
  } catch (error) {
    giveUp(error)
    return null
  }
}

/** Bakes the named PBR recipe in a worker. Resolves to null when it has to be done on the main thread. */
export function bakePbrInWorker(key: string): Promise<BakedPbrPixels | null> {
  const started = early.get(key)
  if (started) {
    // Its pixels go to one canvas only (the buffers are handed over, not copied).
    early.delete(key)
    return started
  }
  return requestBake(key)
}

function requestBake(key: string): Promise<BakedPbrPixels | null> {
  return send(key, 'pbr').then(reply => reply?.albedo && reply.normal
    ? {
        albedo: new Uint8ClampedArray(reply.albedo),
        normal: new Uint8ClampedArray(reply.normal),
        roughness: reply.roughness ? new Uint8ClampedArray(reply.roughness) : null,
      }
    : null)
}

/** The worker with the fewest bakes still owed (ties: round robin). */
function leastBusy(workers: Worker[]) {
  let best = workers[nextWorker % workers.length]!
  let bestLoad = Number.POSITIVE_INFINITY
  for (let offset = 0; offset < workers.length; offset += 1) {
    const worker = workers[(nextWorker + offset) % workers.length]!
    let load = 0
    for (const entry of waiting.values()) if (entry.worker === worker) load += 1
    if (load < bestLoad) {
      best = worker
      bestLoad = load
    }
  }
  nextWorker += 1
  return best
}

type WorkerJob =
  | { kind: 'hand-ao'; position: Float32Array; normal: Float32Array; index: ArrayLike<number> }
  | { kind: 'relief-normal'; relief: Float32Array; width: number; height: number; strength: number }

function send(key: string, kind: 'pbr' | 'scene' | WorkerJob['kind'], group?: string, job?: WorkerJob, transfer: Transferable[] = []): Promise<BakeReply | null> {
  const workers = startPool()
  if (!workers || workers.length === 0) return Promise.resolve(null)
  if (idleTimer !== null) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  const id = nextId
  nextId += 1
  let worker = group ? groupWorker.get(group) : undefined
  if (!worker || !workers.includes(worker)) {
    worker = leastBusy(workers)
    if (group) groupWorker.set(group, worker)
  }
  const target = worker
  return new Promise(resolve => {
    const timer = setTimeout(() => settle(id, null), BAKE_TIMEOUT_MS)
    waiting.set(id, { resolve, timer, worker: target })
    try {
      target.postMessage({ id, key, kind, job }, transfer)
    } catch (error) {
      giveUp(error)
    }
  })
}

/** handOcclusion.ts's bakeHandOcclusion in a worker. Null: do it here instead. */
export function bakeHandOcclusionInWorker(position: Float32Array, normal: Float32Array, index: ArrayLike<number>): Promise<Float32Array | null> {
  return send('hand-ao', 'hand-ao', undefined, { kind: 'hand-ao', position, normal, index })
    .then(reply => reply?.pixels ? new Float32Array(reply.pixels) : null)
}

/** themeTexturePbr.ts's heightToNormal in a worker. Null: do it here instead. */
export function reliefToNormalInWorker(relief: Float32Array, width: number, height: number, strength: number): Promise<Uint8ClampedArray | null> {
  return send('relief-normal', 'relief-normal', undefined, { kind: 'relief-normal', relief, width, height, strength })
    .then(reply => reply?.pixels ? new Uint8ClampedArray(reply.pixels) : null)
}

function sceneGroupOf(key: string) {
  for (const group of SCENE_PIXEL_GROUPS) if ((group as readonly string[]).includes(key)) return group[0]
  return key
}

function requestScenePixels(key: string): Promise<Uint8ClampedArray | null> {
  return send(key, 'scene', sceneGroupOf(key)).then(reply => reply?.pixels ? new Uint8ClampedArray(reply.pixels) : null)
}

/**
 * Computes a named table map (sceneTexturePixels.ts) in a worker; what
 * sceneTextures.ts's setScenePixelBaker takes. Resolves to null when it has
 * to be done on the main thread.
 */
export function bakeScenePixelsInWorker(key: string): Promise<Uint8ClampedArray | null> {
  const started = earlyScene.get(key)
  if (started) {
    earlyScene.delete(key)
    return started
  }
  return requestScenePixels(key)
}

/**
 * Starts the table maps now (felt, rail, wood, chairs: every theme draws
 * them), like prebakeBasementPbr, so they are computed off the main thread
 * while the page loads the room. The room's own request picks them up.
 */
export function prebakeScenePixels() {
  if (unavailable || typeof Worker === 'undefined') return
  for (const group of SCENE_PIXEL_GROUPS) {
    for (const key of group) {
      if (earlyScene.has(key)) continue
      const bake = requestScenePixels(key)
      earlyScene.set(key, bake)
      setTimeout(() => {
        if (earlyScene.get(key) === bake) earlyScene.delete(key)
      }, EARLY_BAKE_KEEP_MS)
    }
  }
}

/**
 * Starts the workers ahead of the first bake: a worker needs a second or so
 * to load its code, and the room knows it will want them well before the
 * theme asks for its first map. Unused, they shut down again after the idle
 * timeout.
 */
export function prewarmPbrWorkers() {
  if (startPool() && waiting.size === 0) scheduleShutdown()
}

/**
 * Starts the basement bakes now, before the 3D room or the landing scene
 * exists (the room page calls it while the name gate is up), so the workers
 * load and bake (or read last visit's pixels back) while the page is still
 * busy with everything else. The room's own request then picks the result up.
 */
export function prebakeBasementPbr() {
  if (unavailable || typeof Worker === 'undefined') return
  for (const key of BASEMENT_PBR_KEYS) {
    if (early.has(key)) continue
    const bake = requestBake(key)
    early.set(key, bake)
    setTimeout(() => {
      if (early.get(key) === bake) early.delete(key)
    }, EARLY_BAKE_KEEP_MS)
  }
}
