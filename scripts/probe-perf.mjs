// Load + steady-state performance probe for the desktop 3D room.
//
// Opens /room/1 on a private table, enters, fills the seats, starts a game and
// reports: time to the first 3D frame, long tasks during load, JS heap,
// renderer.info (dev builds only: the runtime handle is dev-only), draw calls
// per frame (counted on the GL context, so it works on production builds too),
// frame time median/p95 over the sample window and the quality tier the
// FrameBudget settles on.
//
// Usage: POKER_APP_URL=http://localhost:3000 node scripts/probe-perf.mjs [seconds=20] [label]
//   PERF_CPU=4      throttle the CPU 4x (a rough "normal laptop" main thread)
//   PERF_USER_DATA=<dir>  keep the browser profile between runs (a returning player)
//   PERF_PROFILE=load|steady  print the hottest functions (CDP sampling profiler)
//   PERF_PROFILE=alloc  print who allocates during the sample window (garbage per second)
//   PERF_LINKS=1    list every shader link (forces each link: for attribution, not timing)
//   PERF_TIER=0|1|2 pin the quality tier (dev builds)   PERF_SCENE=1  triangle breakdown (dev builds)
//   PERF_SHOT=<png> save a screenshot at the end
//   PERF_ROOM=<code> room code (default 1)   PERF_ASSETS=1  list every 3D file fetched and its bytes
// Leak checks (tiers, theme round trip, scene rebuild) live in scripts/probe-leaks.mjs.
import { chromium } from '@playwright/test'

const appUrl = process.env.POKER_APP_URL ?? 'http://localhost:3000'
const seconds = Number(process.argv[2] ?? 20)
const label = process.argv[3] ?? 'run'
const width = Number(process.env.SNAP_WIDTH ?? 1280)
const height = Number(process.env.SNAP_HEIGHT ?? 800)
const cpuThrottle = Number(process.env.PERF_CPU ?? 1)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const launchOptions = {
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info'],
}
// PERF_USER_DATA=<dir> keeps the browser profile (and so Chrome's GPU shader
// cache) between runs: the second run is what a returning player gets.
const userData = process.env.PERF_USER_DATA
// PERF_LOCK=<file>: one headless browser at a time when several probes share the machine.
// Waits while the file is under 5 minutes old or another headless shell runs, then holds it.
if (process.env.PERF_LOCK) {
  const { existsSync, statSync, writeFileSync, rmSync, readFileSync } = await import('node:fs')
  const { execSync } = await import('node:child_process')
  const lock = process.env.PERF_LOCK
  const owner = `${process.env.PERF_LOCK_NAME ?? 'probe-perf'} ${new Date().toISOString()}`
  for (let waited = 0; waited < 240; waited += 1) {
    const held = existsSync(lock) && Date.now() - statSync(lock).mtimeMs < 5 * 60000
    const busy = process.platform === 'win32' && /chrome-headless/i.test(execSync('tasklist').toString())
    if (!held && !busy) break
    await sleep(5000)
  }
  writeFileSync(lock, `${owner}\n`)
  process.on('exit', () => { try { if (readFileSync(lock, 'utf8').trim() === owner) rmSync(lock) } catch { /* gone */ } })
  process.on('uncaughtException', error => { console.error(error); process.exit(1) })
  process.on('unhandledRejection', error => { console.error(error); process.exit(1) })
}
const browser = userData ? null : await chromium.launch(launchOptions)
const context = userData
  ? await chromium.launchPersistentContext(userData, { ...launchOptions, headless: true, viewport: { width, height } })
  : await browser.newContext({ viewport: { width, height } })
const page = await context.newPage()
// 3D files the room fetches (models, their textures), with their decoded bytes.
const assetBytes = new Map()
if (process.env.PERF_ASSETS) page.on('response', async response => {
  const url = response.url()
  if (!/\/models\/|\.glb(\?|$)/.test(url)) return
  try { assetBytes.set(url.replace(/^https?:\/\/[^/]+/, ''), (await response.body()).length) } catch { /* redirected or gone */ }
})
const errors = []
page.on('pageerror', error => errors.push(`pageerror: ${error.message.slice(0, 240)}`))
page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text().slice(0, 240)}`) })

// Network: what the room downloads (models, chunks).
const downloads = []
page.on('response', response => {
  const url = response.url()
  if (!/\.(glb|js|png|jpg|webp|ktx2|bin)(\?|$)/.test(url)) return
  const length = Number(response.headers()['content-length'] ?? 0)
  downloads.push({ url: url.replace(appUrl, ''), bytes: length })
})

if (process.env.PERF_LINKS) await page.addInitScript(() => { window.__perfLinks = true })
const roomId = `perf${Math.random().toString(36).slice(2, 8)}`
await page.addInitScript(id => {
  // Private table: everybody otherwise lands in room "1".
  const Native = window.WebSocket
  window.__wsUrls = []
  function Patched(url, protocols) {
    const next = typeof url === 'string' ? url.replace(/(\/part(?:y|ies)\/[^/]+\/)1(\?|$)/i, `$1${id}$2`) : url
    window.__wsUrls.push(String(next))
    return protocols === undefined ? new Native(next) : new Native(next, protocols)
  }
  Patched.prototype = Native.prototype
  for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Patched[key] = Native[key]
  window.WebSocket = Patched

  // Long tasks (main-thread blocks over 50ms).
  window.__longTasks = []
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) window.__longTasks.push({ start: Math.round(entry.startTime), ms: Math.round(entry.duration) })
    }).observe({ type: 'longtask', buffered: true })
  } catch { /* unsupported */ }

  // Frame clock: every rAF tick, with the JS time spent inside the callbacks.
  window.__frames = []
  window.__jsMs = []
  const raf = window.requestAnimationFrame.bind(window)
  let lastTick = 0
  let jsThisFrame = 0
  window.requestAnimationFrame = callback => raf(now => {
    if (now !== lastTick) {
      if (lastTick) { window.__frames.push(now - lastTick); window.__jsMs.push(jsThisFrame) }
      lastTick = now
      jsThisFrame = 0
    }
    // GPU time of what this callback draws (a timer query around it), when sampling.
    let query = null
    const timer = window.__gpuTimer
    if (timer?.on && !timer.gl.isContextLost()) {
      query = timer.gl.createQuery()
      timer.gl.beginQuery(timer.ext.TIME_ELAPSED_EXT, query)
    }
    const start = performance.now()
    try { callback(now) } finally {
      jsThisFrame += performance.now() - start
      if (query) { timer.gl.endQuery(timer.ext.TIME_ELAPSED_EXT); timer.pending.push({ query, tick: now }) }
    }
  })

  // Draw calls and triangles per frame, counted on the context itself.
  window.__draws = 0
  window.__tris = 0
  for (const proto of [window.WebGL2RenderingContext?.prototype, window.WebGLRenderingContext?.prototype]) {
    if (!proto) continue
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const native = proto[name]
      if (!native) continue
      proto[name] = function (...args) {
        window.__draws += 1
        const count = name.startsWith('drawElements') ? args[1] : args[2]
        const instances = name.endsWith('Instanced') ? args[args.length - 1] : 1
        if (args[0] === 4) window.__tris += (count / 3) * instances
        return native.apply(this, args)
      }
    }
  }

  // GPU texture memory estimate: level-0 size of every live texture (x1.33 with mips),
  // by bytes per pixel of its internal format. Render targets included.
  window.__texMem = () => {
    let bytes = 0, count = 0, biggest = []
    for (const t of window.__texLive ?? []) {
      const b = t.w * t.h * t.bpp * (t.mips ? 4 / 3 : 1) * (t.cube ? 6 : 1)
      bytes += b; count += 1; biggest.push([Math.round(b / 1024), `${t.w}x${t.h}${t.mips ? 'm' : ''}${t.cube ? 'c' : ''}/${t.bpp}`])
    }
    biggest.sort((a, b) => b[0] - a[0])
    const sizes = {}
    for (const [kb, key] of biggest) { const e = sizes[key] ??= { n: 0, kb: 0 }; e.n += 1; e.kb += kb }
    let rbBytes = 0
    for (const r of window.__rbLive ?? []) rbBytes += r.w * r.h * r.bpp * r.samples
    return { mb: +(bytes / 1048576).toFixed(1), renderbufferMb: +(rbBytes / 1048576).toFixed(1), count, bySize: Object.entries(sizes).sort((a, b) => b[1].kb - a[1].kb).slice(0, 14).map(([k, v]) => `${k} x${v.n} = ${(v.kb / 1024).toFixed(1)}MB`) }
  }
  {
    const proto = window.WebGL2RenderingContext?.prototype
    if (proto) {
      const live = window.__texLive = new Set()
      const bound = new WeakMap() // gl -> { target: record }
      const records = new WeakMap()
      const bppOf = f => ({ 0x8058: 4, 0x8C43: 4, 0x1908: 4, 0x8051: 3, 0x8C41: 3, 0x1907: 3, 0x881A: 8, 0x8814: 16, 0x8229: 1, 0x822B: 2, 0x822D: 2, 0x822F: 4, 0x8C3A: 4, 0x81A5: 2, 0x81A6: 4, 0x8CAC: 4, 0x88F0: 4, 0x1909: 1, 0x190A: 2, 0x1903: 1, 0x8D62: 2 })[f] ?? 4
      const cur = (gl, target) => bound.get(gl)?.[target >= 0x8515 && target <= 0x851A ? 0x8513 : target]
      const nBind = proto.bindTexture
      proto.bindTexture = function (target, tex) {
        const slots = bound.get(this) ?? {}; bound.set(this, slots)
        let rec = tex ? records.get(tex) : null
        if (tex && !rec) { rec = { w: 0, h: 0, bpp: 4, mips: false, cube: target === 0x8513 }; records.set(tex, rec); live.add(rec) }
        slots[target] = rec
        return nBind.call(this, target, tex)
      }
      const nDel = proto.deleteTexture
      proto.deleteTexture = function (tex) { const rec = tex && records.get(tex); if (rec) live.delete(rec); return nDel.call(this, tex) }
      const nStore = proto.texStorage2D
      proto.texStorage2D = function (target, levels, fmt, w, h) { const r = cur(this, target); if (r) { r.w = w; r.h = h; r.bpp = bppOf(fmt); r.mips = levels > 1 } return nStore.call(this, target, levels, fmt, w, h) }
      const nImg = proto.texImage2D
      proto.texImage2D = function (...a) {
        const r = cur(this, a[0])
        if (r && a[1] === 0) {
          if (a.length >= 9) { r.w = a[3]; r.h = a[4] } else { const src = a[5]; r.w = src?.videoWidth || src?.naturalWidth || src?.width || r.w; r.h = src?.videoHeight || src?.naturalHeight || src?.height || r.h }
          r.bpp = bppOf(a[2])
        } else if (r && a[1] > 0) r.mips = true
        return nImg.apply(this, a)
      }
      // Renderbuffers (the multisampled colour and depth of MSAA render targets).
      const buffers = window.__rbLive = new Set()
      const rbRecords = new WeakMap()
      const rbBound = new WeakMap()
      const nBindRb = proto.bindRenderbuffer
      proto.bindRenderbuffer = function (target, rb) {
        let rec = rb ? rbRecords.get(rb) : null
        if (rb && !rec) { rec = { w: 0, h: 0, bpp: 4, samples: 1 }; rbRecords.set(rb, rec); buffers.add(rec) }
        rbBound.set(this, rec)
        return nBindRb.call(this, target, rb)
      }
      const nDelRb = proto.deleteRenderbuffer
      proto.deleteRenderbuffer = function (rb) { const rec = rb && rbRecords.get(rb); if (rec) buffers.delete(rec); return nDelRb.call(this, rb) }
      const nRbs = proto.renderbufferStorage
      proto.renderbufferStorage = function (target, fmt, w, h) { const r = rbBound.get(this); if (r) { r.w = w; r.h = h; r.bpp = bppOf(fmt); r.samples = 1 } return nRbs.call(this, target, fmt, w, h) }
      const nRbsM = proto.renderbufferStorageMultisample
      proto.renderbufferStorageMultisample = function (target, samples, fmt, w, h) { const r = rbBound.get(this); if (r) { r.w = w; r.h = h; r.bpp = bppOf(fmt); r.samples = Math.max(1, samples) } return nRbsM.call(this, target, samples, fmt, w, h) }
      const nGen = proto.generateMipmap
      proto.generateMipmap = function (target) { const r = cur(this, target); if (r) r.mips = true; return nGen.call(this, target) }
    }
  }

  // Every program link, on the page clock (never forces the link to finish).
  window.__linkAt = []
  {
    const proto = window.WebGL2RenderingContext?.prototype
    const nativeLink = proto?.linkProgram
    if (nativeLink) proto.linkProgram = function (program) { window.__linkAt.push(performance.now()); return nativeLink.call(this, program) }
  }

  // PERF_LINKS: every program link with its blocking cost, shader name and caller.
  window.__links = []
  if (window.__perfLinks) {
    const proto = WebGL2RenderingContext.prototype
    const sources = new WeakMap()
    const attached = new WeakMap()
    const nativeSource = proto.shaderSource
    proto.shaderSource = function (shader, source) { sources.set(shader, source); return nativeSource.call(this, shader, source) }
    const nativeAttach = proto.attachShader
    proto.attachShader = function (program, shader) { attached.set(program, [...(attached.get(program) ?? []), shader]); return nativeAttach.call(this, program, shader) }
    const nativeLink = proto.linkProgram
    proto.linkProgram = function (program) {
      const start = performance.now()
      const out = nativeLink.call(this, program)
      this.getProgramParameter(program, this.LINK_STATUS)
      const source = (attached.get(program) ?? []).map(shader => sources.get(shader) ?? '').join('\n')
      const flags = ['USE_SKINNING', 'USE_MORPHTARGETS', 'USE_SHADOWMAP', 'USE_MAP', 'USE_NORMALMAP', 'USE_INSTANCING', 'USE_FOG', 'TONE_MAPPING', 'USE_ENVMAP', 'USE_CLEARCOAT', 'USE_SHEEN', 'USE_ALPHAHASH', 'USE_TRANSMISSION', 'DOUBLE_SIDED', 'USE_BUMPMAP', 'USE_ROUGHNESSMAP', 'USE_EMISSIVEMAP', 'USE_ALPHATEST', 'USE_VERTEX_COLORS']
        .filter(flag => source.includes(`#define ${flag}`)).join(',')
      window.__links.push({
        at: Math.round(start), ms: Math.round(performance.now() - start),
        name: source.match(/#define SHADER_NAME (\S+)/)?.[1] ?? '?',
        type: source.match(/#define SHADER_TYPE (\S+)/)?.[1] ?? '',
        lights: (source.match(/NUM_SPOT_LIGHTS (\d+)/)?.[1] ?? '') + '/' + (source.match(/NUM_POINT_LIGHTS (\d+)/)?.[1] ?? '') + '/' + (source.match(/NUM_SPOT_LIGHT_SHADOWS (\d+)/)?.[1] ?? ''),
        morphs: source.match(/MORPHTARGETS_COUNT (\d+)/)?.[1] ?? '',
        flags, hash: source.length,
        stack: new Error().stack.split('\n').slice(2, 14).map(line => line.trim().split(' ')[1]).filter(name => name && !/^(WebGL|get|set|render|project|new|Object|https?:|acquire|init)/.test(name)).slice(0, 5).join('<'),
      })
      return out
    }
  }

  // First 3D frame: the stage flags itself after its fourth rendered frame.
  window.__sceneReadyAt = null
  window.__modelsAt = null
  window.__stageAt = null
  const watch = () => {
    const stage = document.querySelector('.desktop-3d-stage')
    if (stage && window.__stageAt === null) window.__stageAt = performance.now()
    if (stage?.dataset.sceneReady === 'true' && window.__sceneReadyAt === null) window.__sceneReadyAt = performance.now()
    // A full table: seven other players, every one with their model in.
    if (Number(stage?.dataset.riggedAvatarTargets ?? 0) >= 7 && Number(stage?.dataset.avatarModelsLoaded ?? 0) >= 7) { window.__modelsAt = performance.now(); return }
    raf(watch)
  }
  raf(watch)
}, roomId)

const client = await context.newCDPSession(page)
if (cpuThrottle > 1) await client.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle })

async function clickVisible(name) {
  const locator = page.getByRole('button', { name })
  const count = await locator.count()
  for (let index = 0; index < count; index += 1) {
    const candidate = locator.nth(index)
    if (await candidate.isVisible().catch(() => false)) {
      if (await candidate.click({ timeout: 1500 }).then(() => true, () => false)) return true
    }
  }
  return false
}

// PERF_PROFILE=load|steady prints the hottest functions (CDP sampling profiler).
const profileMode = process.env.PERF_PROFILE ?? ''
async function startProfile() {
  await client.send('Profiler.enable')
  await client.send('Profiler.setSamplingInterval', { interval: 500 })
  await client.send('Profiler.start')
}
async function stopProfile(title) {
  const { profile } = await client.send('Profiler.stop')
  const byId = new Map(profile.nodes.map(node => [node.id, node]))
  const parent = new Map()
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id)
  const keyOf = frame => `${frame.functionName || '(anon)'} ${frame.url.split('/').pop().split('?')[0]}:${frame.lineNumber}`
  const self = new Map()
  const inclusive = new Map()
  profile.samples.forEach((sample, index) => {
    const ms = (profile.timeDeltas[index] ?? 0) / 1000
    const own = keyOf(byId.get(sample).callFrame)
    self.set(own, (self.get(own) ?? 0) + ms)
    const seen = new Set()
    for (let id = sample; id !== undefined; id = parent.get(id)) {
      const key = keyOf(byId.get(id).callFrame)
      if (seen.has(key)) continue
      seen.add(key)
      inclusive.set(key, (inclusive.get(key) ?? 0) + ms)
    }
  })
  const top = (map, n) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, ms]) => `${ms.toFixed(0).padStart(7)} ms  ${key}`).join('\n')
  console.log(`--- ${title}: self time\n${top(self, Number(process.env.TOP ?? 45))}\n--- ${title}: inclusive\n${top(inclusive, Number(process.env.TOP_INCLUSIVE ?? 70))}`)
}

const result = { label, url: appUrl, size: `${width}x${height}`, cpuThrottle }
const navStart = Date.now()
await page.goto(`${appUrl}/room/${process.env.PERF_ROOM ?? '1'}`, { waitUntil: 'load', timeout: 180000 })
result.pageLoadMs = Date.now() - navStart
// A kept profile remembers the name and walks straight in: time from navigation then.
const nameBox = page.getByPlaceholder('e.g. PhilIvey')
const needsName = await nameBox.waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)
if (needsName) await nameBox.fill('PerfProbe')
if (profileMode === 'load') await startProfile()
const enterAt = needsName ? await page.evaluate(() => performance.now()) : 0
result.enteredBy = needsName ? 'name form' : 'remembered name (timed from navigation)'
if (needsName) await page.getByRole('button', { name: 'Enter Room' }).click()
await page.waitForFunction(() => window.__sceneReadyAt !== null, null, { timeout: 180000 })
const marks = await page.evaluate(() => ({ stageAt: window.__stageAt, readyAt: window.__sceneReadyAt, ws: window.__wsUrls }))
result.enterToStageMs = Math.round(marks.stageAt - enterAt)
result.enterToFirst3dFrameMs = Math.round(marks.readyAt - enterAt)
// Load phases (ms between consecutive p3d:* marks; see markLoad in DesktopPokerRoom3D).
result.loadPhases = await page.evaluate(() => {
  const marks = performance.getEntriesByType('mark').filter(mark => mark.name.startsWith('p3d:')).sort((a, b) => a.startTime - b.startTime)
  return marks.map((mark, index) => `${mark.name.slice(4)}@${Math.round(mark.startTime)}${index ? ` (+${Math.round(mark.startTime - marks[index - 1].startTime)})` : ''}`)
})
// Deferred per-pixel texture bakes (texturePaintQueue.ts): what each cost on the main thread.
result.texturePaints = await page.evaluate(() => {
  const paints = performance.getEntriesByType('measure').filter(entry => entry.name.startsWith('p3d-paint:'))
  const inWorker = performance.getEntriesByType('measure').filter(entry => entry.name.startsWith('p3d-bake-worker:'))
  return {
    worker: inWorker.map(entry => `${entry.name.slice(16)}:${Math.round(entry.duration)}`).join(' '),
    count: paints.length,
    totalMs: Math.round(paints.reduce((sum, entry) => sum + entry.duration, 0)),
    each: paints.map(entry => `${entry.name.slice(10)}:${Math.round(entry.duration)}`).join(' '),
  }
})
result.dog = await page.evaluate(() => {
  const dog = window.__roomDog?.dog
  if (!dog) return null
  let triangles = 0
  dog.model?.root.traverse(object => { if (object.isMesh) triangles += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3 })
  return { loaded: Boolean(dog.model), failed: dog.failed, shown: Boolean(dog.model?.root.visible), triangles }
})
result.wsRoom = (marks.ws.find(url => /part/.test(url)) ?? '').replace(/\?.*/, '')

const stageData = key => page.evaluate(k => document.querySelector('.desktop-3d-stage')?.dataset[k] ?? null, key)
for (let attempt = 0; attempt < 40; attempt += 1) {
  if (Number(await stageData('riggedAvatarTargets') ?? 0) >= 7) break
  await clickVisible('Fill seats')
  await sleep(700)
}
result.seated = Number(await stageData('riggedAvatarTargets') ?? 0)
const modelsStart = Date.now()
await page.waitForFunction(
  n => Number(document.querySelector('.desktop-3d-stage')?.dataset.avatarModelsLoaded ?? 0) >= n,
  result.seated, { timeout: 120000 }
).catch(() => {})
result.modelsLoaded = Number(await stageData('avatarModelsLoaded') ?? 0)
result.fillToModelsMs = Date.now() - modelsStart
result.enterToAllModelsMs = Math.round((await page.evaluate(() => window.__modelsAt ?? performance.now())) - enterAt)
if (profileMode === 'load') { await sleep(1500); await stopProfile('load') }
await clickVisible(/^Start game$/)
await sleep(8000)
// Steady state starts once shaders stop linking (a link is a one-off stall, not the frame cost).
for (let waited = 0; waited < 60; waited += 1) {
  const quietFor = await page.evaluate(() => performance.now() - (window.__linkAt[window.__linkAt.length - 1] ?? 0))
  if (quietFor > 6000) break
  await sleep(1000)
}
result.linksBeforeSample = await page.evaluate(() => window.__linkAt.length)
if (profileMode === 'steady') await startProfile()
if (profileMode === 'alloc') await client.send('HeapProfiler.startSampling', { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true })

const load = await page.evaluate(() => {
  const tasks = window.__longTasks.slice()
  return {
    longTasks: tasks.length,
    longTaskTotalMs: tasks.reduce((sum, task) => sum + task.ms, 0),
    longTaskMaxMs: Math.max(0, ...tasks.map(task => task.ms)),
    longTaskTop: tasks.slice().sort((a, b) => b.ms - a.ms).slice(0, 8),
  }
})
result.load = load

const rendererInfo = () => page.evaluate(() => {
  const runtime = document.querySelector('.desktop-3d-stage')?.__pokerRuntime
  if (!runtime) return null
  const info = runtime.renderer.info
  return { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0 }
})
const heap = async () => {
  await client.send('HeapProfiler.collectGarbage').catch(() => {})
  return page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576))
}

// PERF_TIER=0|1|2 pins the quality tier (dev builds only), to cost each tier on its own.
if (process.env.PERF_TIER !== undefined) {
  result.forcedTier = await page.evaluate(want => {
    const runtime = document.querySelector('.desktop-3d-stage')?.__pokerRuntime
    if (!runtime) return 'no runtime (production build)'
    const budget = runtime.frameBudget
    budget.push = () => {
      if (budget.level === want) return null
      budget.level = budget.level < want ? budget.level + 1 : budget.level - 1
      return budget.level
    }
    return want
  }, Number(process.env.PERF_TIER))
  await sleep(2500)
}
result.gpu = await page.evaluate(() => {
  const gl = document.querySelector('.desktop-3d-canvas')?.getContext('webgl2')
  const info = gl?.getExtension('WEBGL_debug_renderer_info')
  return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null
})
result.tierBeforeSample = await stageData('postFx')
const steady = await page.evaluate(async sampleSeconds => {
  window.__frames.length = 0
  window.__jsMs.length = 0
  window.__longTasks.length = 0
  const draws = []
  const tris = []
  const tiers = []
  const linksAtStart = window.__linkAt.length
  // GPU time per frame: timer queries wrapped around the frame's own callbacks (see the rAF hook).
  const gl = document.querySelector('.desktop-3d-canvas')?.getContext('webgl2') ?? null
  const ext = gl?.getExtension('EXT_disjoint_timer_query_webgl2') ?? null
  const gpuByTick = new Map()
  const timer = ext ? { on: true, gl, ext, pending: [] } : null
  window.__gpuTimer = timer
  const collectGpu = () => {
    if (!timer) return
    for (let i = timer.pending.length - 1; i >= 0; i -= 1) {
      const { query, tick } = timer.pending[i]
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) continue
      gpuByTick.set(tick, (gpuByTick.get(tick) ?? 0) + gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
      gl.deleteQuery(query)
      timer.pending.splice(i, 1)
    }
  }
  await new Promise(resolve => {
    const start = performance.now()
    const tick = () => {
      collectGpu()
      draws.push(window.__draws); tris.push(window.__tris)
      window.__draws = 0; window.__tris = 0
      const tier = document.querySelector('.desktop-3d-stage')?.dataset.postFx ?? '?'
      if (tiers[tiers.length - 1]?.tier !== tier) tiers.push({ tier, at: Math.round((performance.now() - start) / 100) / 10 })
      if (performance.now() - start >= sampleSeconds * 1000) { resolve(); return }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const pct = (list, p) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0 }
  const avg = list => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length)
  const frames = window.__frames.slice()
  if (timer) timer.on = false
  await new Promise(done => setTimeout(done, 300))
  collectGpu()
  const gpu = [...gpuByTick.values()]
  draws.shift(); tris.shift()
  return {
    frames: frames.length,
    fps: +(frames.length / sampleSeconds).toFixed(1),
    frameP50: +pct(frames, 0.5).toFixed(1),
    frameP95: +pct(frames, 0.95).toFixed(1),
    frameP99: +pct(frames, 0.99).toFixed(1),
    frameMax: +Math.max(0, ...frames).toFixed(1),
    jsMsP50: +pct(window.__jsMs, 0.5).toFixed(2),
    jsMsP95: +pct(window.__jsMs, 0.95).toFixed(2),
    gpuMsP50: gpu.length ? +pct(gpu, 0.5).toFixed(2) : null,
    gpuMsP95: gpu.length ? +pct(gpu, 0.95).toFixed(2) : null,
    linksDuringSample: window.__linkAt.length - linksAtStart,
    drawCallsP50: pct(draws, 0.5),
    drawCallsMax: Math.max(0, ...draws),
    trianglesP50: Math.round(pct(tris, 0.5)),
    longTasks: window.__longTasks.length,
    longTaskMaxMs: Math.max(0, ...window.__longTasks.map(task => task.ms)),
    tiers,
  }
}, seconds)
result.steady = steady
if (profileMode === 'steady') await stopProfile(`steady ${seconds}s`)
if (profileMode === 'alloc') {
  const { profile } = await client.send('HeapProfiler.stopSampling')
  const self = new Map()
  const walk = node => {
    const key = `${node.callFrame.functionName || '(anon)'} ${node.callFrame.url.split('/').pop().split('?')[0]}:${node.callFrame.lineNumber}`
    if (node.selfSize) self.set(key, (self.get(key) ?? 0) + node.selfSize)
    node.children.forEach(walk)
  }
  walk(profile.head)
  const total = [...self.values()].reduce((a, b) => a + b, 0)
  console.log(`--- allocated ${(total / 1048576 / seconds).toFixed(1)} MB/s\n${[...self].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([key, bytes]) => `${(bytes / 1024 / seconds).toFixed(0).padStart(7)} KB/s  ${key}`).join('\n')}`)
}
result.tierAfterSample = await stageData('postFx')
result.rendererInfo = await rendererInfo()
result.programsByShader = await page.evaluate(() => {
  const runtime = document.querySelector('.desktop-3d-stage')?.__pokerRuntime
  if (!runtime) return null
  const counts = {}
  for (const program of runtime.renderer.info.programs ?? []) counts[program.name || program.type] = (counts[program.name || program.type] ?? 0) + 1
  return counts
})
// PERF_SCENE: where the triangles and draw calls are (dev builds only).
if (process.env.PERF_SCENE) {
  result.scene = await page.evaluate(() => {
    const runtime = document.querySelector('.desktop-3d-stage')?.__pokerRuntime
    if (!runtime) return null
    const groups = new Map()
    let total = 0
    let casters = 0
    runtime.scene.traverseVisible(object => {
      if (!(object.isMesh || object.isPoints || object.isSprite) || !object.geometry) return
      if (!object.layers.test(runtime.camera.layers)) return
      const geometry = object.geometry
      const count = geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0)
      const range = Number.isFinite(geometry.drawRange.count) ? Math.min(count, geometry.drawRange.count) : count
      const tris = Math.round(range / 3) * (object.isInstancedMesh ? object.count : 1)
      const path = []
      for (let node = object; node && node !== runtime.scene; node = node.parent) path.unshift(node.name || node.type)
      const key = path.slice(0, 2).join('/').replace(/[0-9a-f]{8,}|-[A-Za-z0-9_]{12,}/g, '*')
      const entry = groups.get(key) ?? { tris: 0, draws: 0, casterTris: 0 }
      entry.tris += tris
      entry.draws += Array.isArray(object.material) ? object.material.length : 1
      if (object.castShadow) { entry.casterTris += tris; casters += tris }
      groups.set(key, entry)
      total += tris
    })
    return {
      totalTris: total,
      shadowCasterTris: casters,
      top: [...groups.entries()].sort((a, b) => b[1].tris - a[1].tris).slice(0, 28).map(([key, v]) => `${v.tris} tris / ${v.draws} draws / casts ${v.casterTris}  ${key}`),
    }
  })
}
result.textureMemory = await page.evaluate(() => window.__texMem())
result.heapMb = await heap()
result.glbBytes = downloads.filter(d => /\.glb/.test(d.url)).reduce((sum, d) => sum + d.bytes, 0)
result.glbFiles = downloads.filter(d => /\.glb/.test(d.url)).map(d => `${d.url.split('/').pop()}:${Math.round(d.bytes / 1024)}k`)

// PERF_SHOT=<file.png> saves what the room looks like at the end of the run.
if (process.env.PERF_SHOT) await page.screenshot({ path: process.env.PERF_SHOT })

if (process.env.PERF_LINKS) {
  const links = await page.evaluate(() => window.__links)
  const phase = link => link.at < marks.readyAt ? 'beforeFirstFrame' : link.at < enterAt + result.enterToAllModelsMs ? 'modelLoads' : 'inGame'
  const summary = {}
  for (const link of links) {
    const bucket = summary[phase(link)] ??= { count: 0, ms: 0 }
    bucket.count += 1; bucket.ms += link.ms
  }
  result.links = summary
  console.log(links.map(link => `${phase(link).padEnd(16)} t=${String(link.at).padStart(6)} ${String(link.ms).padStart(5)}ms ${link.name} ${link.type} L${link.lights} m${link.morphs} ${link.flags} #${link.hash} :: ${link.stack}`).join('\n'))
}
result.errors = errors.slice(0, 6)
if (process.env.PERF_ASSETS) result.assets = { totalBytes: [...assetBytes.values()].reduce((sum, bytes) => sum + bytes, 0), files: Object.fromEntries(assetBytes) }
console.log(JSON.stringify(result, null, 1))
const st = result.steady
console.log(`SUMMARY ${label}: first3dFrame=${result.enterToFirst3dFrameMs}ms allModels=${result.enterToAllModelsMs}ms loadLongTasks=${result.load.longTasks}/${result.load.longTaskTotalMs}ms(max ${result.load.longTaskMaxMs}) `
  + `fps=${st.fps} frame p50/p95/p99/max=${st.frameP50}/${st.frameP95}/${st.frameP99}/${st.frameMax} js p50/p95=${st.jsMsP50}/${st.jsMsP95} gpu p50/p95=${st.gpuMsP50}/${st.gpuMsP95} `
  + `draws=${st.drawCallsP50} tris=${st.trianglesP50} tier=${st.tiers.map(t => `${t.tier}@${t.at}`).join('>')} heap=${result.heapMb}MB links=${result.linksBeforeSample}+${st.linksDuringSample} `
  + `texMem=${result.textureMemory.mb}MB+rb${result.textureMemory.renderbufferMb}MB info=${JSON.stringify(result.rendererInfo)} steadyLongTasks=${st.longTasks}(max ${st.longTaskMaxMs}) errors=${result.errors.length}`)
await context.close()
await browser?.close()
