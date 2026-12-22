// Freeze hunter for a whole game. Loads the room on a private table, plays hands with bots,
// triggers every social effect, seats a new player mid-hand, switches theme, forces all-ins, and
// lists every frame gap over the threshold (load and play) with the beat it fell in, the shader
// links and slow GL calls inside it, and the hottest functions sampled during it.
// Works on production builds (the socket is rewritten to a private table).
// Usage: POKER_APP_URL=http://localhost:3471 node scripts/probe-game.mjs [thresholdMs=50]
//   GAME_LOCK=<file>  hold a machine-wide lock while running     GAME_SHOTS=<dir>  screenshots at each beat
//   GAME_TRACE=1     also names what the browser's GPU process was busy with during each gap (idle main thread)
//   PARTY_HOST=<host>  another local game server than localhost:1999
//   GAME_ONLY=load    stop once the table is full                GAME_TOP=<n>      functions listed per gap
import { chromium } from '@playwright/test'
import { existsSync, rmSync, statSync, writeFileSync } from 'node:fs'

const appUrl = process.env.POKER_APP_URL ?? 'http://localhost:3000'
const threshold = Number(process.argv[2] ?? 50)
const topCount = Number(process.env.GAME_TOP ?? 6)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const lock = process.env.GAME_LOCK
if (lock) {
  while (existsSync(lock) && Date.now() - statSync(lock).mtimeMs < 10 * 60000) await sleep(3000)
  writeFileSync(lock, 'probe-game (freezes agent)\n')
  process.on('exit', () => rmSync(lock, { force: true }))
}
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const context = await browser.newContext({ viewport: { width: Number(process.env.SNAP_WIDTH ?? 1920), height: Number(process.env.SNAP_HEIGHT ?? 1080) } })
const page = await context.newPage()
const errors = []
page.on('console', message => { if (message.text().startsWith('[tap]')) console.log(message.text()) })
page.on('pageerror', error => errors.push(error.message.slice(0, 200)))
page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text().slice(0, 200)) })

await page.addInitScript(({ id, trace, party }) => {
  const Native = window.WebSocket
  const sockets = []
  function Patched(url, protocols) {
    const next = typeof url === 'string' ? url.replace(/(\/part(?:y|ies)\/[^/]+\/)1(\?|$)/i, `$1${id}$2`).replace(/localhost:1999/, party) : url
    const socket = protocols === undefined ? new Native(next) : new Native(next, protocols)
    sockets.push(socket)
    // Lady Luck only comes after a winning streak: window.__lady = { ... } writes her into every snapshot.
    const listen = socket.addEventListener.bind(socket)
    socket.addEventListener = (type, listener, options) => listen(type, type !== 'message' ? listener : event => {
      let out = event
      if (window.__lady && typeof event.data === 'string' && event.data.startsWith('{"type":"room_snapshot"')) {
        const data = JSON.parse(event.data)
        if (data.state) { data.state.companion = window.__lady; out = new MessageEvent('message', { data: JSON.stringify(data) }) }
      }
      if (typeof listener === 'function') listener.call(socket, out); else listener.handleEvent(out)
    }, options)
    socket.addEventListener('message', event => {
      try {
        const data = JSON.parse(event.data)
        if (data.type === 'room_snapshot') window.__snap = data
        if (data.type === 'room_snapshot') {
          const game = data.state ?? data.room?.gameState ?? data.gameState ?? data.snapshot?.gameState
          const key = `${game?.phase}/${game?.communityCards?.length ?? 0}`
          if (key !== window.__phaseKey) { window.__phaseKey = key; window.__beats.push({ at: performance.now(), name: key }) }
        }
      } catch { /* not json */ }
    })
    return socket
  }
  Patched.prototype = Native.prototype
  for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Patched[key] = Native[key]
  window.WebSocket = Patched
  window.__send = message => sockets.filter(s => s.readyState === 1).at(-1)?.send(JSON.stringify(message))
  window.__beats = []
  window.__gaps = []
  window.__frames = []
  window.__js = []
  let last = 0
  const raf = window.requestAnimationFrame.bind(window)
  let step = ''
  const tick = now => {
    const at = performance.now()
    if (last) { window.__frames.push(at - last); if (at - last > 28) window.__gaps.push({ start: last, end: at }) }
    last = at
    const now2 = document.querySelector('.desktop-3d-stage')?.dataset.qualityStep
    if (now2 && now2 !== step) { step = now2; window.__beats.push({ at, name: `tier${now2}` }) }
    raf(tick)
  }
  raf(tick)
  window.__gl = []
  const proto = WebGL2RenderingContext.prototype
  const sources = new WeakMap(), attached = new WeakMap()
  const wrap = (name, note, always) => {
    const native = proto[name]
    proto[name] = function (...args) {
      const start = performance.now()
      const out = native.apply(this, args)
      const ms = performance.now() - start
      if (always || ms > 4) window.__gl.push({ at: start, ms, name, program: note ? args[0] : null })
      return out
    }
  }
  const describe = program => {
    const text = (attached.get(program) ?? []).map(s => sources.get(s) ?? '').join('\n')
    const defs = ['USE_SKINNING', 'USE_MORPHTARGETS', 'USE_INSTANCING', 'USE_ENVMAP', 'USE_ALPHATEST', 'USE_MAP', 'USE_FOG', 'DOUBLE_SIDED', 'OPAQUE', 'USE_SHADOWMAP', 'USE_CLEARCOAT', 'USE_SHEEN'].filter(f => new RegExp(`#define ${f}\\b`).test(text)).join(',')
    return `${text.match(/#define SHADER_TYPE (\S+)/)?.[1] ?? '?'} ${text.match(/#define SHADER_NAME (\S*)/)?.[1] ?? ''} [${defs}] L${text.match(/NUM_SPOT_LIGHTS (\d+)/)?.[1] ?? ''}/${text.match(/NUM_POINT_LIGHTS (\d+)/)?.[1] ?? ''} #${text.length}`
  }
  window.__describe = describe
  // What makes this program different from the most similar earlier one: its #define lines.
  window.__diff = (program, earlier) => {
    const defs = p => new Set((attached.get(p) ?? []).flatMap(s => (sources.get(s) ?? '').split('\n').filter(l => /^\s*#define /.test(l))))
    const own = defs(program)
    let best = null
    for (const other of earlier) { const theirs = defs(other); const d = [...own].filter(l => !theirs.has(l)).map(l => `+${l}`).concat([...theirs].filter(l => !own.has(l)).map(l => `-${l}`)); if (!best || d.length < best.length) best = d }
    return best ? (best.length ? best.slice(0, 6).join(' ') : 'same defines as an earlier one') : 'first'
  }
  const nSource = proto.shaderSource
  proto.shaderSource = function (s, t) { sources.set(s, t); return nSource.call(this, s, t) }
  const nAttach = proto.attachShader
  proto.attachShader = function (p, s) { attached.set(p, [...(attached.get(p) ?? []), s]); return nAttach.call(this, p, s) }
  wrap('linkProgram', args => describe(args[0]), true)
  wrap('getProgramParameter', args => describe(args[0]))
  wrap('getProgramInfoLog', args => describe(args[0]))
  wrap('getUniformLocation', args => describe(args[0]))
  for (const name of ['texImage2D', 'texSubImage2D', 'texStorage2D', 'generateMipmap', 'bufferData', 'readPixels', 'clientWaitSync', 'getBufferSubData', 'drawElements', 'drawArrays', 'drawElementsInstanced', 'getError', 'checkFramebufferStatus', 'compileShader', 'useProgram', 'getParameter', 'fenceSync', 'texSubImage3D']) if (proto[name]) wrap(name)
  if (!trace) return
  // What the GPU meets for the first time (a program with a new target or vertex layout is compiled again
  // inside the GPU process), and every big upload.
  let program = null, target = 0
  const targets = new WeakMap(), seen = new Set(), ids = new WeakMap()
  let nextId = 1
  const idOf = o => { if (!o) return 0; if (!ids.has(o)) ids.set(o, nextId++); return ids.get(o) }
  const use = proto.useProgram; proto.useProgram = function (p) { program = p; return use.call(this, p) }
  const bind = proto.bindFramebuffer; proto.bindFramebuffer = function (t, f) { if (t !== this.READ_FRAMEBUFFER) target = idOf(f); return bind.call(this, t, f) }
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const native = proto[name]
    proto[name] = function (...args) { const key = `${idOf(program)}/${target}`; if (!seen.has(key)) { seen.add(key); window.__gl.push({ at: performance.now(), ms: 0, name: 'firstDraw', program, extra: `fb${target}` }) } return native.apply(this, args) }
  }
  const up = proto.texSubImage2D; proto.texSubImage2D = function (...a) { const src = a.at(-1), w = a.length > 7 ? a[4] : src?.width, h = a.length > 7 ? a[5] : src?.height; if (w * h > 60000) window.__gl.push({ at: performance.now(), ms: 0, name: 'upload', extra: `${w}x${h} ${src?.constructor?.name}` }); return up.apply(this, a) }
  const bd = proto.bufferData; proto.bufferData = function (...a) { const n = a[1]?.byteLength ?? a[1]; if (n > 100000) window.__gl.push({ at: performance.now(), ms: 0, name: 'buffer', extra: `${Math.round(n / 1024)}K` }); return bd.apply(this, a) }
}, { id: `game${Math.random().toString(36).slice(2, 8)}`, trace: Boolean(process.env.GAME_TRACE), party: process.env.PARTY_HOST ?? 'localhost:1999' })

const cdp = await context.newCDPSession(page)
const beat = name => page.evaluate(n => { window.__beats.push({ at: performance.now(), name: n }) }, name)
const send = message => page.evaluate(m => window.__send(m), message)
const shot = async name => { if (process.env.GAME_SHOTS) await page.screenshot({ path: `${process.env.GAME_SHOTS}/${name}.png` }) }
const click = name => page.evaluate(n => { const b = [...document.querySelectorAll('button')].find(x => new RegExp(n, 'i').test(x.textContent ?? '') && x.offsetParent && !x.disabled); b?.click(); return Boolean(b) }, name)
const stage = key => page.evaluate(k => Number(document.querySelector('.desktop-3d-stage')?.dataset[k] ?? 0), key)

// The GPU process runs the GL calls the page only queues: uploads, mipmaps, shader variants, presents.
const gpuTasks = []
let tracing = null
if (process.env.GAME_TRACE) {
  tracing = await browser.newBrowserCDPSession()
  const names = new Map()
  tracing.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      if (e.name === 'thread_name') names.set(`${e.pid}/${e.tid}`, e.args?.name)
      else if (e.ph === 'X' && e.dur > 3000) gpuTasks.push({ at: e.ts / 1000, ms: e.dur / 1000, name: e.name, thread: `${e.pid}/${e.tid}`, args: JSON.stringify(e.args ?? {}).slice(0, 160) })
    }
  })
  tracing.names = names
  await tracing.send('Tracing.start', { transferMode: 'ReportEvents', bufferUsageReportingInterval: 0, traceConfig: { recordMode: 'recordContinuously', traceBufferSizeInKb: 400000, includedCategories: ['gpu', 'toplevel', 'disabled-by-default-gpu.service', 'viz', 'gpu.angle', 'devtools.timeline'] } }).catch(error => console.log('trace:', error.message))
}
await page.goto(`${appUrl}/room/1`, { waitUntil: 'load', timeout: 120000 })
await cdp.send('Performance.enable')
await cdp.send('Profiler.enable')
await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
await cdp.send('Profiler.start')
// The profiler's clock against the page's: the tightest of a few round trips.
let clockOffset = 0, best = Infinity
for (let i = 0; i < 8; i += 1) {
  const a = await page.evaluate(() => performance.now())
  const { metrics } = await cdp.send('Performance.getMetrics')
  const b = await page.evaluate(() => performance.now())
  if (b - a < best) { best = b - a; clockOffset = metrics.find(m => m.name === 'Timestamp').value * 1000 - (a + b) / 2 }
}
const nameBox = page.getByPlaceholder('e.g. PhilIvey')
await nameBox.fill('Prober')
await beat('enter')
const enterAt = await page.evaluate(() => performance.now())
await page.getByRole('button', { name: 'Enter Room' }).click()
await page.waitForFunction(() => document.querySelector('.desktop-3d-stage')?.dataset.sceneReady === 'true', null, { timeout: 120000 })
const readyAt = await page.evaluate(() => performance.now())
await beat('ready')
for (let i = 0; i < 40 && await stage('riggedAvatarTargets') < 6; i += 1) { await click('Fill seats'); await sleep(600) }
await beat('filled')
await page.waitForFunction(() => { const d = document.querySelector('.desktop-3d-stage')?.dataset; return Number(d?.avatarModelsLoaded) >= Number(d?.riggedAvatarTargets) }, null, { timeout: 90000 }).catch(() => {})
await sleep(4000)
await beat('play')
const playAt = await page.evaluate(() => performance.now())
const linksLoad = await page.evaluate(() => window.__gl.filter(e => e.name === 'linkProgram').length)
if (process.env.GAME_ONLY !== 'load') {
  await click('^Start game$')
  const others = () => page.evaluate(() => {
    const s = window.__snap?.room ?? window.__snap?.snapshot ?? window.__snap
    return (window.__snap?.state?.players ?? s?.players ?? s?.gameState?.players ?? []).filter(p => p.isBot).map(p => p.id)
  })
  const act = kind => page.evaluate(k => {
    const q = k === 'all_in' ? 'button[data-action="all-in"],button[data-action="allin"],button[data-action="all_in"]' : 'button[data-action="check"],button[data-action="call"],button[data-action="check-call"]'
    const b = [...document.querySelectorAll(q)].find(x => !x.disabled); b?.click(); return Boolean(b)
  }, kind)
  const tap = label => page.evaluate(l => { const b = [...document.querySelectorAll('button')].find(x => x.offsetParent && new RegExp(l, 'i').test(`${x.getAttribute('aria-label') ?? ''} ${x.title}`)); b?.click(); console.log('[tap]', l, b?.getAttribute('aria-label')); return Boolean(b) }, label)
  const playFor = async (ms, kind = 'call') => { const end = Date.now() + ms; while (Date.now() < end) { await act(kind); await sleep(400) } }
  await playFor(9000)
  const ids = await others()
  const steps = [
    ['peek', () => send({ type: 'peek_cards', peeking: true }), 1500],
    ['beer', () => send({ type: 'order_drink', kind: 'beer' }), 6000],
    ['buy-shot', () => ids[0] && send({ type: 'buy_shot', targetId: ids[0] }), 5000],
    ['shot', () => send({ type: 'order_drink', kind: 'shot' }), 5000],
    ['flick', () => ids[1] && send({ type: 'flick_chip', targetId: ids[1] }), 4000],
    ['punch', () => ids[2] && send({ type: 'punch_player', targetId: ids[2] }), 5000],
    ['sticky', () => ids[3] && send({ type: 'sticky_note', targetId: ids[3], text: 'fish' }), 4000],
    ['emote', () => send({ type: 'table_emote', emote: '🔥' }), 3000],
    ['trip', () => send({ type: 'dev_fun', action: 'trip' }), 6000],
    ['blackout', () => ids[4] && send({ type: 'dev_fun', action: 'blackout', targetId: ids[4] }), 5000],
    ['new-player', async () => { if (ids[5]) await send({ type: 'remove_player', targetId: ids[5] }); await sleep(2500); await send({ type: 'add_bots', count: 1 }); await click('Fill seats') }, 9000],
    ['menu-open', () => tap('menu|settings'), 2500],
    ['menu-close', () => page.keyboard.press('Escape'), 1500],
    ['chat-open', () => tap('chat'), 2500],
    ['chat-close', () => page.keyboard.press('Escape'), 1500],
    ['lady-comes', () => page.evaluate(() => { const s = window.__snap?.state; window.__lady = { id: 'probe-lady', ownerId: s?.viewerId ?? s?.players?.[0]?.id, reason: 'streak', streak: 2, mood: 'arrive', since: Date.now(), muted: false } }), 9000],
    ['lady-flirts', () => page.evaluate(() => { window.__lady = { ...window.__lady, mood: 'flirt', since: Date.now() } }), 9000],
    ['lady-goes', () => page.evaluate(() => { window.__lady = { ...window.__lady, mood: 'sulk_leave', since: Date.now() } }), 6000],
    ['all-in-1', () => act('all_in'), 100],
  ]
  for (const [name, run, ms] of steps) { await beat(name); await run(); await playFor(ms); await shot(name) }
  for (let i = 0; i < 2; i += 1) { await beat(`allin-run-${i}`); await playFor(18000, 'all_in'); await send({ type: 'rebuy' }) }
  await shot('allin')
}
const { profile } = await cdp.send('Profiler.stop')
const data = await page.evaluate(() => { const linked = []; for (const e of window.__gl) if (e.name === 'linkProgram') { e.diff = linked.length > 60 ? window.__diff(e.program, linked) : ''; linked.push(e.program) } for (const e of window.__gl) { e.note = e.program ? window.__describe(e.program) : ''; delete e.program } return ({ gaps: window.__gaps, beats: window.__beats, gl: window.__gl, frames: window.__frames, marks: performance.getEntriesByType('mark').filter(m => m.name.startsWith('p3d:')).map(m => `${m.name.slice(4)}@${Math.round(m.startTime)}`), late: performance.getEntriesByType('mark').filter(m => m.name.startsWith('p3d-late:')).map(m => `@${Math.round(m.startTime)} ${m.name.slice(9)}`), tier: document.querySelector('.desktop-3d-stage')?.dataset.qualityStep }) })
if (tracing) {
  const ended = new Promise(resolve => tracing.once('Tracing.tracingComplete', resolve))
  await tracing.send('Tracing.end')
  await ended
}
await browser.close()

const byId = new Map(profile.nodes.map(node => [node.id, node]))
const parent = new Map()
for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id)
const label = frame => `${frame.functionName || '(anon)'}${frame.lineNumber >= 0 && frame.url ? `:${frame.lineNumber}` : ''}`
const samples = []
let clock = profile.startTime / 1000
profile.samples.forEach((id, index) => { const dt = profile.timeDeltas[index] / 1000; clock += dt; samples.push({ at: clock - clockOffset, ms: dt, id }) })
const explain = gap => {
  const self = new Map(), incl = new Map()
  for (const sample of samples) {
    if (sample.at < gap.start || sample.at > gap.end) continue
    const own = label(byId.get(sample.id).callFrame)
    self.set(own, (self.get(own) ?? 0) + sample.ms)
    const seen = new Set()
    for (let id = sample.id; id !== undefined; id = parent.get(id)) { const key = label(byId.get(id).callFrame); if (!seen.has(key)) { seen.add(key); incl.set(key, (incl.get(key) ?? 0) + sample.ms) } }
  }
  const top = (map, n, min) => [...map].sort((a, b) => b[1] - a[1]).filter(e => e[1] >= min && !/^\((root|program)\)$/.test(e[0])).slice(0, n).map(e => `${Math.round(e[1])} ${e[0]}`).join(' | ')
  return `   self: ${top(self, topCount, 3)}\n   incl: ${top(incl, topCount * 3, 8)}`
}
const report = (title, from, to) => {
  const gaps = data.gaps.filter(g => g.start >= from && g.start < to && g.end - g.start >= threshold)
  console.log(`\n===== ${title}: ${gaps.length} gaps >= ${threshold}ms, total ${Math.round(gaps.reduce((s, g) => s + g.end - g.start, 0))}ms, worst ${Math.round(Math.max(0, ...gaps.map(g => g.end - g.start)))}ms`)
  for (const gap of gaps) {
    const beatNow = data.beats.filter(b => b.at <= gap.end).slice(-3).map(b => b.name).join(' > ')
    const gl = data.gl.filter(e => e.at >= gap.start - (tracing ? 40 : 0) && e.at <= gap.end)
    console.log(`\n${Math.round(gap.end - gap.start)}ms @${Math.round(gap.start)} [${beatNow}]`)
    const links = gl.filter(e => e.name === 'linkProgram')
    const slow = gl.filter(e => e.ms > 8).sort((a, b) => b.ms - a.ms).slice(0, 4)
    if (links.length) console.log(`   links ${links.length}: ${links.slice(0, 4).map(e => e.note).join(' ; ')}`)
    if (slow.length) console.log(`   slow gl: ${slow.map(e => `${e.name} ${Math.round(e.ms)}ms ${e.note}`).join(' ; ')}`)
    const news = gl.filter(e => e.name === 'firstDraw' || e.name === 'upload' || e.name === 'buffer')
    if (news.length) console.log(`   new to the GPU (${news.length}): ${news.slice(0, 14).map(e => `${e.name} ${e.extra} ${e.note ?? ''}`).join(' ; ')}`)
    if (tracing) {
      const busy = gpuTasks.filter(t => t.at - clockOffset < gap.end && t.at + t.ms - clockOffset > gap.start && t.ms > 4 && !/RunTask|ThreadControllerImpl|ThreadPool_RunTask|ExecuteDeferredRequest|CommandBuffer|Flush|FunctionCall|SimpleWatcher|CHROMIUM$/.test(t.name)).sort((a, b) => b.ms - a.ms)
      if (busy.length) console.log(`   trace: ${busy.slice(0, 8).map(t => `${Math.round(t.ms)} ${t.name} (${tracing.names.get(t.thread) ?? t.thread}) ${t.args === '{}' ? '' : t.args}`).join(' | ')}`)
    }
    console.log(explain(gap))
  }
}
report('LOAD', 0, playAt)
if (process.env.GAME_ONLY !== 'load') {
  report('PLAY', playAt, Infinity)
  console.log(`\n===== drawn late (still linking): ${data.late.join(' ; ')}`)
  console.log('\n===== links during play')
  for (const link of data.gl.filter(e => e.name === 'linkProgram' && e.at >= playAt)) console.log(`@${Math.round(link.at)} [${data.beats.filter(b => b.at <= link.at).slice(-2).map(b => b.name).join(' > ')}] ${link.note} ${link.diff}`)
}
console.log(`\nSUMMARY first3d=${Math.round(readyAt - enterAt)}ms linksLoad=${linksLoad} tier=${data.tier} marks=${data.marks.join(' ')}`)
if (errors.length) console.log('errors:', [...new Set(errors)].slice(0, 12))
