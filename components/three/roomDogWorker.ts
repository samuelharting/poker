/**
 * Web worker: sculpts the basement dog (about 0.25 s) and bakes its fur, nose
 * and bed textures (about 0.25 s) off the main thread, and hands the arrays
 * back as transferable buffers. Started by roomDogWorkerClient.ts; the page
 * does the same work on the main thread if this worker cannot start or does
 * not answer. The output is bit for bit what the main thread would make.
 */
import { buildDogMeshData, dogMeshBuffers } from './roomDog'
import { computeDogTexturePixels } from './roomDogMaterials'

interface DogBakeRequest {
  /** Texture keys to bake (createDogMaterials' blankKeys). */
  keys: string[]
  /** Whether to sculpt the mesh too. */
  mesh: boolean
}

/** The slice of the worker global this file uses (the project compiles against the DOM lib, not the worker one). */
interface DogWorkerScope {
  onmessage: ((event: MessageEvent<DogBakeRequest>) => void) | null
  postMessage: (message: unknown, transfer?: Transferable[]) => void
}

const scope = self as unknown as DogWorkerScope

scope.onmessage = (event: MessageEvent<DogBakeRequest>) => {
  const { keys, mesh } = event.data
  try {
    // The mesh first: it is what the room waits on longest.
    if (mesh) {
      const data = buildDogMeshData()
      scope.postMessage({ mesh: data }, dogMeshBuffers(data))
    }
    for (const key of keys) {
      const pixels = computeDogTexturePixels(key)
      scope.postMessage({ key, pixels }, [pixels.buffer as ArrayBuffer])
    }
    scope.postMessage({ done: true })
  } catch (error) {
    scope.postMessage({ error: String(error) })
  }
}
