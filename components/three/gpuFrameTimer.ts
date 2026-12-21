/**
 * How long the GPU spends on a frame, from EXT_disjoint_timer_query_webgl2.
 * Results arrive a few frames later without ever stalling. Where the browser
 * does not offer the extension `available` is false and the frame budget works
 * from frame times alone. Only one frame in `EVERY` is timed.
 *
 * Put begin/end tightly around the draw calls. The GPU works on them while they
 * are still being handed over, so its time is never shorter than the main
 * thread's own time between begin and end: `submitMs` comes along so the reader
 * can tell a busy GPU from one that was waiting for work.
 */
export interface GpuSample {
  gpuMs: number
  submitMs: number
}

const EVERY = 3
const MAX_PENDING = 4

interface TimerExtension {
  TIME_ELAPSED_EXT: number
  GPU_DISJOINT_EXT: number
}

export class GpuFrameTimer {
  readonly available: boolean
  private readonly gl: WebGL2RenderingContext | null
  private readonly ext: TimerExtension | null
  private readonly pending: Array<{ query: WebGLQuery; submitMs: number }> = []
  private readonly free: WebGLQuery[] = []
  private open: WebGLQuery | null = null
  private openedAt = 0
  private frame = 0
  private results: GpuSample[] = []

  constructor(context: WebGLRenderingContext | WebGL2RenderingContext) {
    const gl = typeof WebGL2RenderingContext !== 'undefined' && context instanceof WebGL2RenderingContext ? context : null
    let ext: TimerExtension | null = null
    try {
      ext = (gl?.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension | null | undefined) ?? null
    } catch {
      // Not offered here.
    }
    this.gl = ext ? gl : null
    this.ext = ext
    this.available = Boolean(ext)
  }

  begin() {
    const { gl, ext } = this
    this.frame += 1
    if (!gl || !ext || this.frame % EVERY !== 0 || this.pending.length >= MAX_PENDING) return
    // Someone else (a perf probe) is timing this frame: timers cannot nest.
    if (gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return
    const query = this.free.pop() ?? gl.createQuery()
    if (!query) return
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    this.open = query
    this.openedAt = performance.now()
  }

  end() {
    const { gl, ext } = this
    if (!gl || !ext) return
    if (this.open) {
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      this.pending.push({ query: this.open, submitMs: performance.now() - this.openedAt })
      this.open = null
    }
    this.collect()
  }

  /** The times that came in since the last call. */
  take(): GpuSample[] {
    const results = this.results
    this.results = []
    return results
  }

  /** Forget what is in flight: those frames were drawn with other settings. */
  drop() {
    const { gl } = this
    this.results = []
    if (!gl) return
    for (const { query } of this.pending) gl.deleteQuery(query)
    this.pending.length = 0
  }

  private collect() {
    const { gl, ext } = this
    if (!gl || !ext) return
    while (this.pending.length > 0) {
      const { query, submitMs } = this.pending[0]!
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return
      this.pending.shift()
      const ms = Number(gl.getQueryParameter(query, gl.QUERY_RESULT)) / 1e6
      // The GPU changed speed or was reset while timing: the number means nothing.
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT) && ms > 0 && ms < 2000) this.results.push({ gpuMs: ms, submitMs })
      this.free.push(query)
    }
  }
}
