// GPU resource leak probe for the desktop 3D room (dev server only: it needs
// the dev-only __pokerRuntime handle and window.__pokerSetTableTheme).
//
// With a full table mid-hand it records renderer.info (geometries, textures,
// programs) and then checks that each of these returns to that baseline:
//   1. quality tier 0 -> 1 -> 2 -> 0 (render targets, shadow map, AO buffers)
//   2. theme basement -> lounge -> basement (theme props and patched textures)
//   3. a full scene rebuild (dispose + create): the disposed renderer must hold
//      nothing, and the new scene must match the old one.
// It also counts shader links during each step (a tier change should link none).
//
// Usage: node scripts/probe-leaks.mjs
import { chromium } from '@playwright/test'

const appUrl = process.env.POKER_APP_URL ?? 'http://localhost:3000'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info'],
})
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(`pageerror: ${error.message.slice(0, 240)}`))
page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text().slice(0, 240)}`) })
const client = await context.newCDPSession(page)

const roomId = `leak${Math.random().toString(36).slice(2, 8)}`
await page.addInitScript(id => {
  const Native = window.WebSocket
  function Patched(url, protocols) {
    const next = typeof url === 'string' ? url.replace(/(\/part(?:y|ies)\/[^/]+\/)1(\?|$)/i, `$1${id}$2`) : url
    return protocols === undefined ? new Native(next) : new Native(next, protocols)
  }
  Patched.prototype = Native.prototype
  for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Patched[key] = Native[key]
  window.WebSocket = Patched
  window.__linkCount = 0
  const proto = window.WebGL2RenderingContext?.prototype
  const nativeLink = proto?.linkProgram
  if (nativeLink) proto.linkProgram = function (program) { window.__linkCount += 1; return nativeLink.call(this, program) }
}, roomId)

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
const stage = key => page.evaluate(k => document.querySelector('.desktop-3d-stage')?.dataset[k] ?? null, key)
const sceneReady = () => page.waitForFunction(() => document.querySelector('.desktop-3d-stage')?.dataset.sceneReady === 'true', null, { timeout: 180000 })

await page.goto(`${appUrl}/room/1`, { waitUntil: 'load', timeout: 180000 })
await page.getByPlaceholder('e.g. PhilIvey').fill('LeakProbe')
await page.getByRole('button', { name: 'Enter Room' }).click()
await sceneReady()
for (let attempt = 0; attempt < 40; attempt += 1) {
  if (Number(await stage('riggedAvatarTargets') ?? 0) >= 7) break
  await clickVisible('Fill seats')
  await sleep(700)
}
await page.waitForFunction(() => Number(document.querySelector('.desktop-3d-stage')?.dataset.avatarModelsLoaded ?? 0) >= 7, null, { timeout: 120000 }).catch(() => {})
// No game: a hand in progress keeps changing the chip and card counts.
await sleep(12000)

const snapshot = () => page.evaluate(() => {
  const runtime = document.querySelector('.desktop-3d-stage')?.__pokerRuntime
  if (!runtime) return null
  const info = runtime.renderer.info
  return {
    geometries: info.memory.geometries,
    textures: info.memory.textures,
    programs: info.programs?.length ?? 0,
    tier: document.querySelector('.desktop-3d-stage')?.dataset.postFx,
    links: window.__linkCount,
  }
})
const heap = async () => {
  await client.send('HeapProfiler.collectGarbage').catch(() => {})
  return page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576))
}
/** Pins the quality tier and waits for the room to get there. */
const setTier = async want => {
  await page.evaluate(level => {
    const budget = document.querySelector('.desktop-3d-stage').__pokerRuntime.frameBudget
    budget.push = () => {
      if (budget.level === level) return null
      budget.level = budget.level < level ? budget.level + 1 : budget.level - 1
      return budget.level
    }
  }, want)
  await sleep(3500)
}
const setTheme = async id => {
  await page.evaluate(theme => window.__pokerSetTableTheme(theme), id)
  await sleep(6000)
}

const report = { room: roomId }
report.baseline = { ...(await snapshot()), heapMb: await heap() }

// 1. Quality tiers down and back up.
const tiers = []
for (const tier of [1, 2, 1, 0]) {
  const before = await snapshot()
  await setTier(tier)
  const after = await snapshot()
  tiers.push({ to: tier, shows: after.tier, geometries: after.geometries, textures: after.textures, programs: after.programs, linksDuringStep: after.links - before.links })
}
report.tiers = tiers
report.afterTiers = await snapshot()

// 2. Theme away and back, twice.
const themes = []
for (const theme of ['lounge', 'basement', 'lounge', 'basement']) {
  await setTheme(theme)
  const after = await snapshot()
  themes.push({ theme, geometries: after.geometries, textures: after.textures, programs: after.programs })
}
report.themes = themes
report.afterThemes = { ...(await snapshot()), heapMb: await heap() }

// 3. Full rebuild (the path a lost context or a black frame takes), twice.
const rebuilds = []
for (let round = 0; round < 2; round += 1) {
  await page.evaluate(() => {
    const host = document.querySelector('.desktop-3d-stage')
    window.__oldRuntime = host.__pokerRuntime
    host.dataset.sceneReady = 'false'
    host.__pokerRuntime.onBroken()
  })
  await page.waitForFunction(() => {
    const host = document.querySelector('.desktop-3d-stage')
    return host.__pokerRuntime && host.__pokerRuntime !== window.__oldRuntime && window.__oldRuntime.disposed
  }, null, { timeout: 60000 })
  await page.waitForFunction(() => Number(document.querySelector('.desktop-3d-stage')?.dataset.avatarModelsLoaded ?? 0) >= 7, null, { timeout: 120000 }).catch(() => {})
  await sleep(12000)
  const old = await page.evaluate(() => {
    const info = window.__oldRuntime.renderer.info
    const left = { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0 }
    window.__oldRuntime = null
    return left
  })
  rebuilds.push({ disposedRendererStillHolds: old, newScene: await snapshot(), heapMb: await heap() })
}
report.rebuilds = rebuilds
report.errors = errors.slice(0, 8)
console.log(JSON.stringify(report, null, 1))
await context.close()
await browser.close()
