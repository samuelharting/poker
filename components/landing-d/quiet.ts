/**
 * "Is the page quiet?" Everything heavy on the landing (the 3D room, warming
 * the table's code) waits here, so it never lands on top of typing or a tap.
 */

/** This long after the last key or tap, the page counts as quiet again. */
const SETTLE_MS = 450

let lastInputAt = Number.NEGATIVE_INFINITY
let watching = false
let held = false

function watchInput() {
  if (watching) return
  watching = true
  const note = () => { lastInputAt = performance.now() }
  for (const type of ['keydown', 'pointerdown', 'input', 'wheel']) window.addEventListener(type, note, { passive: true, capture: true })
}

/** While someone is filling in their name, the 3D does not build at all. */
export function holdScene(hold: boolean) {
  held = hold
}

function idle(run: () => void, timeout: number) {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout })
  else window.setTimeout(run, 30)
}

function when(ready: () => boolean, signal: AbortSignal | undefined): Promise<void> {
  watchInput()
  return new Promise(resolve => {
    const check = () => idle(() => {
      if (signal?.aborted || ready()) resolve()
      else window.setTimeout(check, 120)
    }, 400)
    check()
  })
}

const settled = () => performance.now() - lastInputAt > SETTLE_MS

/** Resolves when nobody is typing or tapping and the browser has spare time (or on abort). */
export function whenQuiet(signal?: AbortSignal) {
  return when(settled, signal)
}

/** The same, and no name is being typed: the 3D build takes its steps on this. */
export function whenSceneMayRun(signal?: AbortSignal) {
  return when(() => !held && settled(), signal)
}

/** Resolves once the page's own files are in, so nothing optional competes with them. */
export function whenLoaded(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve()
  return new Promise(resolve => window.addEventListener('load', () => resolve(), { once: true }))
}
