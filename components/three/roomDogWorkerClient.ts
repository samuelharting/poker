/**
 * Main-thread side of roomDogWorker.ts: one short-lived worker that sculpts
 * the dog and bakes its textures. Every failure mode (no Worker support, the
 * chunk failing to load, a bake throwing, no answer in time) ends in
 * `onFail`, and the caller does the rest on the main thread, exactly as before.
 */
import type { DogMeshData } from './roomDog'

export interface DogBakeHandlers {
  onMesh: (data: DogMeshData) => void
  onTexture: (key: string, pixels: Uint8ClampedArray) => void
  /** Everything asked for has arrived. */
  onDone: () => void
  /** The worker is gone; whatever has not arrived yet must be made on the main thread. */
  onFail: (reason: unknown) => void
}

interface DogBakeReply {
  mesh?: DogMeshData
  key?: string
  pixels?: Uint8ClampedArray
  done?: boolean
  error?: string
}

/** A worker that has not finished by now is given up on (the main thread takes over). */
const DOG_BAKE_TIMEOUT_MS = 20_000

/** Whether this page can bake the dog in a worker at all (not in tests or server rendering). */
export function canBakeDogInWorker() {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined'
}

/** Starts the bake. @returns a cancel function (safe to call at any time, more than once). */
export function bakeDogInWorker(request: { keys: readonly string[]; mesh: boolean }, handlers: DogBakeHandlers): () => void {
  let worker: Worker | null = null
  let settled = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const stop = () => {
    settled = true
    if (timer !== null) clearTimeout(timer)
    timer = null
    worker?.terminate()
    worker = null
  }
  const fail = (reason: unknown) => {
    if (settled) return
    stop()
    handlers.onFail(reason)
  }
  try {
    // The URL must be spelled out here: the bundler finds the worker entry by this exact expression.
    worker = new Worker(new URL('./roomDogWorker.ts', import.meta.url), { name: 'poker-dog-bake' })
    worker.onmessage = (event: MessageEvent<DogBakeReply>) => {
      if (settled) return
      const reply = event.data
      try {
        if (reply.error) throw new Error(reply.error)
        if (reply.mesh) handlers.onMesh(reply.mesh)
        if (reply.key && reply.pixels) handlers.onTexture(reply.key, reply.pixels)
        if (reply.done) {
          stop()
          handlers.onDone()
        }
      } catch (error) {
        fail(error)
      }
    }
    worker.onerror = event => {
      event.preventDefault?.()
      fail(event.message)
    }
    timer = setTimeout(() => fail('timed out'), DOG_BAKE_TIMEOUT_MS)
    worker.postMessage({ keys: [...request.keys], mesh: request.mesh })
  } catch (error) {
    // Fail on the next tick: the caller is still setting up.
    settled = false
    setTimeout(() => fail(error), 0)
  }
  return () => {
    if (!settled) stop()
  }
}
