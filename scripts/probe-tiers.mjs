// Quality controller probe (production or dev build): how fast the room settles on a rung and what it runs at.
//
// Opens a PRIVATE table (every page otherwise lands in room 1), fills the seats, plays, and prints
// one line per 2 s: the rung (tier.fine), fps, the controller's own CPU / GPU numbers. Saves a picture.
//
// Usage: POKER_APP_URL=http://localhost:3475 node scripts/probe-tiers.mjs [seconds=40] [label]
//   SNAP_WIDTH / SNAP_HEIGHT / SNAP_DPR   viewport in CSS pixels and device pixel ratio
//   PERF_CPU=4        CPU throttle (CDP)
//   FAKE_GPU="..."    renderer string the page sees; FAKE_CORES / FAKE_MEMORY too
//   SOFT=1            SwiftShader (software rendering), the worst case
//   PIN=2.0           pin a rung (localStorage poker-night:render-pin)
//   STORED='{...}'    seed poker-night:render-step (a returning player)
//   NO_TIMER=1        hide the GPU timer extension
//   LOSE=1            lose the WebGL context for good after the run, to see the 2D way out
//   PARTY=localhost:1998  another local game server
//   PERF_LOCK=<file>  one browser at a time; PERF_SHOT=<png>
import { chromium } from '@playwright/test'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'

const appUrl = process.env.POKER_APP_URL ?? 'http://localhost:3475'
const seconds = Number(process.argv[2] ?? 40)
const label = process.argv[3] ?? 'run'
const env = process.env
const width = Number(env.SNAP_WIDTH ?? 1920)
const height = Number(env.SNAP_HEIGHT ?? 1080)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
if (/vercel\.app|poker-night\./.test(appUrl)) throw new Error('Local servers only.')

if (env.PERF_LOCK) {
  const owner = `probe-tiers ${process.pid}`
  while (existsSync(env.PERF_LOCK) && Date.now() - statSync(env.PERF_LOCK).mtimeMs < 10 * 60000) await sleep(3000)
  writeFileSync(env.PERF_LOCK, owner)
  process.on('exit', () => { try { if (readFileSync(env.PERF_LOCK, 'utf8') === owner) rmSync(env.PERF_LOCK) } catch { /* gone */ } })
}
for (const signal of ['uncaughtException', 'unhandledRejection']) process.on(signal, error => { console.error(error); process.exit(1) })
const watchdog = setTimeout(() => { console.error('probe timed out'); process.exit(1) }, 280_000)

const browser = await chromium.launch({
  args: env.SOFT
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
    : ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
})
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(env.SNAP_DPR ?? 1) })
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(`pageerror: ${error.message.slice(0, 200)}`))
page.on('console', message => { if (/error|warning/.test(message.type())) errors.push(message.text().slice(0, 200)) })
await page.addInitScript(options => {
  const Native = window.WebSocket
  function Patched(url, protocols) {
    const next = typeof url === "string" ? url.replace("localhost:1999", options.party).replace(/(\/part(?:y|ies)\/[^/]+\/)1(\?|$)/i, `$1${options.id}$2`) : url
    return protocols === undefined ? new Native(next) : new Native(next, protocols)
  }
  Patched.prototype = Native.prototype
  for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Patched[key] = Native[key]
  window.WebSocket = Patched
  if (options.pin) localStorage.setItem('poker-night:render-pin', options.pin)
  if (options.stored) localStorage.setItem('poker-night:render-step', options.stored)
  if (options.cores) Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => options.cores })
  if (options.memory) Object.defineProperty(navigator, 'deviceMemory', { get: () => options.memory })
  for (const proto of [window.WebGL2RenderingContext?.prototype, window.WebGLRenderingContext?.prototype]) {
    if (!proto) continue
    const getParameter = proto.getParameter
    if (options.gpu) proto.getParameter = function (name) { return name === 0x9246 ? options.gpu : getParameter.call(this, name) }
    const getExtension = proto.getExtension
    if (options.noTimer) proto.getExtension = function (name) { return /timer_query/.test(name) ? null : getExtension.call(this, name) }
  }
  // Shader links: a rung change must never cause one.
  window.__links = 0
  const link = window.WebGL2RenderingContext?.prototype.linkProgram
  if (link) window.WebGL2RenderingContext.prototype.linkProgram = function (program) { window.__links += 1; return link.call(this, program) }
  window.__frames = []
  let last = 0
  const tick = now => { if (last) window.__frames.push(now - last); last = now; requestAnimationFrame(tick) }
  requestAnimationFrame(tick)
}, {
  id: `tier${Math.random().toString(36).slice(2, 8)}`, pin: env.PIN, stored: env.STORED, gpu: env.FAKE_GPU,
  cores: Number(env.FAKE_CORES ?? 0), memory: Number(env.FAKE_MEMORY ?? 0), noTimer: Boolean(env.NO_TIMER), party: env.PARTY ?? 'localhost:1999',
})
const client = await context.newCDPSession(page)
if (env.PERF_CPU) await client.send('Emulation.setCPUThrottlingRate', { rate: Number(env.PERF_CPU) })

const clickVisible = async name => {
  for (const candidate of await page.getByRole('button', { name }).all()) {
    if (await candidate.isVisible().catch(() => false) && await candidate.click({ timeout: 1500 }).then(() => true, () => false)) return true
  }
  return false
}
const read = () => page.evaluate(() => {
  const stage = document.querySelector('.desktop-3d-stage')
  const canvas = document.querySelector('.desktop-3d-canvas')
  const frames = window.__frames.splice(0).sort((a, b) => a - b)
  const total = frames.reduce((sum, ms) => sum + ms, 0)
  return {
    step: stage?.dataset.qualityStep ?? 'none', load: stage?.dataset.qualityStats ?? '', baked: stage?.dataset.bakedRoom, tier: stage?.dataset.deviceTier,
    ready: stage?.dataset.sceneReady === 'true', models: Number(stage?.dataset.avatarModelsLoaded ?? 0), seats: Number(stage?.dataset.riggedAvatarTargets ?? 0),
    links: window.__links,
    canvas: canvas ? `${canvas.width}x${canvas.height}` : 'none',
    rafFps: total ? Math.round(frames.length / total * 10000) / 10 : 0, p50: Math.round((frames[frames.length >> 1] ?? 0) * 10) / 10, p95: Math.round((frames[Math.floor(frames.length * 0.95)] ?? 0) * 10) / 10,
    notice: [...document.querySelectorAll('.three-fallback-notice, .three-webgl-status')].filter(node => node.getClientRects().length).map(node => node.textContent.trim()).join(' | '),
    layout: document.querySelector('[data-layout]')?.dataset.layout ?? '',
  }
})

const startedAt = Date.now()
await page.goto(`${appUrl}/room/1`, { waitUntil: 'load', timeout: 120000 })
const nameBox = page.getByPlaceholder('e.g. PhilIvey')
if (await nameBox.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false)) {
  await nameBox.fill('TierProbe')
  await page.getByRole('button', { name: 'Enter Room' }).click()
}
const loadLimit = Number(env.LOAD_LIMIT ?? 90) * 1000
for (let waited = 0; waited < loadLimit; waited += 500) {
  const state = await read()
  if (state.ready || state.layout === '2d') break
  if (env.SHOT_LOADING && waited === 25_000) await page.screenshot({ path: env.SHOT_LOADING })
  await sleep(500)
}
console.log(`${label}: 3D ready after ${((Date.now() - startedAt) / 1000).toFixed(1)}s`, JSON.stringify(await read()))
for (let attempt = 0; attempt < 20 && (await read()).seats < 7; attempt += 1) {
  await clickVisible('Fill seats')
  await sleep(600)
}
for (let attempt = 0; attempt < 5 && !(await clickVisible(/^Start game$/)); attempt += 1) await sleep(1000)
await read()
let line = ''
for (let second = 2; second <= seconds; second += 2) {
  await sleep(2000)
  const state = await read()
  line = `${label} t=${String(second).padStart(3)} rung=${state.step} room=${state.baked} canvas=${state.canvas} models=${state.models}/${state.seats} links=${state.links} raf=${state.rafFps} p50/p95=${state.p50}/${state.p95} ${state.load}${state.notice ? ` NOTICE "${state.notice}"` : ''}${state.layout === '2d' ? ' [2D]' : ''}`
  console.log(line)
}
if (env.PROFILE) {
  // PROFILE=8: the hottest functions over that many seconds (readable names on a dev build).
  await client.send('Profiler.enable')
  await client.send('Profiler.start')
  await sleep(Number(env.PROFILE) * 1000)
  const { profile } = await client.send('Profiler.stop')
  const parents = new Map()
  for (const node of profile.nodes) for (const child of node.children ?? []) parents.set(child, node)
  const byId = new Map(profile.nodes.map(node => [node.id, node]))
  const nameOf = node => `${node.callFrame.functionName || '(anon)'} ${node.callFrame.url.split('/').pop().split('?')[0]}:${node.callFrame.lineNumber}`
  const self = new Map()
  const all = new Map()
  profile.samples.forEach((id, index) => {
    const ms = (profile.timeDeltas[index] ?? 0) / 1000
    const seen = new Set()
    for (let node = byId.get(id), first = true; node; node = parents.get(node.id), first = false) {
      const name = nameOf(node)
      if (first) self.set(name, (self.get(name) ?? 0) + ms)
      if (!seen.has(name)) all.set(name, (all.get(name) ?? 0) + ms)
      seen.add(name)
    }
  })
  const top = (map, count) => [...map].sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, ms]) => `${Math.round(ms)}ms ${name}`).join('\n  ')
  console.log(`self:\n  ${top(self, 14)}\ninclusive:\n  ${top(all, 34)}`)
}
if (env.PERF_SHOT) await page.screenshot({ path: env.PERF_SHOT })
// SWEEP=0.0,0.2,1.0: hold each rung for 7 s in this same page; SWEEP_DIR saves a picture of each.
for (const rung of (env.SWEEP ?? '').split(',').filter(Boolean)) {
  await page.evaluate(want => { window.__pokerRenderPin = want }, rung)
  await sleep(3500)
  await read()
  const loads = []
  for (let i = 0; i < 4; i += 1) { await sleep(1000); loads.push((await read())) }
  console.log(`${label} sweep ${rung} -> ${loads[3].step} ${loads[3].canvas} links=${loads[3].links} ${loads.map(state => state.load).join(' | ')}`)
  if (env.SWEEP_DIR) await page.screenshot({ path: `${env.SWEEP_DIR}/${label}-${rung}.png` })
}
if (env.LOSE) {
  await page.evaluate(() => document.querySelector('.desktop-3d-canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
  await sleep(1200)
  console.log('context lost, 1 s later:', JSON.stringify(await read()))
  if (env.PERF_SHOT) await page.screenshot({ path: env.PERF_SHOT.replace('.png', '-lost.png') })
  await sleep(9000)
  console.log('10 s later:', JSON.stringify(await read()))
}
if (env.CLICK) {
  console.log('click', env.CLICK, await clickVisible(new RegExp(env.CLICK)))
  await sleep(1500)
  console.log('after click:', JSON.stringify(await read()))
  if (env.PERF_SHOT) await page.screenshot({ path: env.PERF_SHOT.replace('.png', '-clicked.png') })
}
if (errors.length) console.log('messages:', [...new Set(errors)].slice(0, 8).join('\n  '))
clearTimeout(watchdog)
await browser.close()
process.exit(0)
