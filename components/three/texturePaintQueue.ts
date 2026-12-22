/**
 * Deferred per-pixel texture bakes.
 *
 * The room's procedural PBR maps (felt fibre, leather, wood, paneling, floor,
 * rug) are computed pixel by pixel on the main thread: 0.2-0.5 s each, ~3 s in
 * all. Nothing can be drawn before the shaders have linked anyway (the driver
 * does that in the background, see shaderWarmup.ts), so while the 3D room is
 * warming up those bakes are queued here instead of run on the spot: the
 * texture is handed out at once with its canvas still blank and painted a
 * moment later, while the links are still in flight. Both waits overlap
 * instead of adding up.
 *
 * The queue drains itself, one bake per task, so the page stays responsive
 * between bakes and no bake is ever lost if the room goes away. The contract
 * that keeps a blank texture off the screen: the frame loop never draws while
 * the queue is non-empty (it waits while it is holding for links, and flushes
 * the rest synchronously otherwise). Outside a live room (tests, the avatar
 * lab, server rendering) nothing is deferred.
 */

type PaintJob = () => void

const queue: Array<{ job: PaintJob; label: string }> = []
/** Bakes running somewhere else (a worker) whose pixels are not on their canvas yet. */
let asyncPending = 0
let deferring = 0
let pumpScheduled = false

function pump() {
  pumpScheduled = false
  if (queue.length === 0) return
  runTexturePaints(0)
  schedulePump()
}

function schedulePump() {
  if (pumpScheduled || queue.length === 0 || typeof setTimeout !== 'function') return
  pumpScheduled = true
  setTimeout(pump, 0)
}

/** A live room turns deferral on for its lifetime (nested: several rooms may overlap during a rebuild). */
export function beginDeferredTexturePaint() {
  deferring += 1
}

/** The room is gone: paints whatever is left (the canvases are shared caches) and turns deferral off. */
export function endDeferredTexturePaint() {
  deferring = Math.max(0, deferring - 1)
  if (deferring === 0) flushTexturePaints()
}

export function isTexturePaintDeferred() {
  return deferring > 0
}

/**
 * Runs `job` later (see the contract above), or right now when nothing is
 * deferring. `label` names the bake in the performance timeline
 * ('p3d-paint:<label>' measures, read by scripts/probe-perf.mjs).
 */
export function queueTexturePaint(job: PaintJob, label = 'texture') {
  if (deferring > 0) {
    queue.push({ job, label })
    schedulePump()
  } else {
    job()
  }
}

/**
 * Registers a bake that finishes on its own later (a worker computing the
 * pixels). It counts as pending until the returned function is called, so the
 * frame loop keeps waiting for it during a hold.
 */
export function trackAsyncTexturePaint() {
  asyncPending += 1
  let finished = false
  return () => {
    if (finished) return
    finished = true
    asyncPending = Math.max(0, asyncPending - 1)
  }
}

/**
 * Canvases handed out blank whose pixels are still coming (a queued paint or a
 * worker bake). Uploading one now would only send a blank image to the GPU and
 * upload it again once painted, so warm-up uploads skip them until then.
 */
const unpainted = new WeakSet<object>()

export function markCanvasUnpainted(canvas: object) {
  unpainted.add(canvas)
}

export function markCanvasPainted(canvas: object) {
  unpainted.delete(canvas)
}

export function isCanvasUnpainted(canvas: unknown) {
  return typeof canvas === 'object' && canvas !== null && unpainted.has(canvas)
}

/**
 * Baked pixels as an image three uploads as it is: no canvas to fill, and none for the browser to
 * read back again (0.1-0.3 s of a room's load went on that). Null where there is no ImageData.
 */
export function pixelImage(pixels: Uint8ClampedArray, width: number, height: number): ImageData | null {
  if (typeof ImageData !== 'function' || pixels.length !== width * height * 4) return null
  try {
    return new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height)
  } catch {
    return null
  }
}

/** Half the pixels each way, every four averaged: what the GPU's own first smaller copy would hold (for data maps, not colours). */
export function halvePixels(pixels: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const across = width >> 1
  const down = height >> 1
  const out = new Uint8ClampedArray(across * down * 4)
  const row = width * 4
  for (let y = 0, to = 0; y < down; y += 1) {
    for (let from = y * 2 * row, end = from + across * 8; from < end; from += 8) {
      for (let channel = 0; channel < 4; channel += 1, to += 1) {
        const at = from + channel
        out[to] = (pixels[at]! + pixels[at + 4]! + pixels[at + row]! + pixels[at + row + 4]!) / 4
      }
    }
  }
  return out
}

/** Bakes not on their canvas yet: queued here, or still out with a worker. */
export function pendingTexturePaints() {
  return queue.length + asyncPending
}

/**
 * Paints queued textures until `budgetMs` is spent (a job that has started
 * always finishes). @returns how many are still waiting.
 */
export function runTexturePaints(budgetMs: number) {
  const start = performance.now()
  while (queue.length > 0) {
    const { job, label } = queue.shift()!
    const jobStart = performance.now()
    try {
      job()
    } catch (error) {
      console.warn('A procedural texture could not be painted.', error)
    }
    const now = performance.now()
    try {
      performance.measure(`p3d-paint:${label}`, { start: jobStart, end: now })
    } catch {
      // Timeline entries are a diagnostic nicety only.
    }
    if (now - start >= budgetMs) break
  }
  return queue.length
}

export function flushTexturePaints() {
  runTexturePaints(Number.POSITIVE_INFINITY)
}
