// Matches the baked room (tiers 2 and 3, bakedRoom.ts) to the realtime one after a lighting change.
//
// Renders the empty room from the seated camera twice in a dev build (realtime at rung 1.0, baked at 2.0
// with its correction off), in linear light before tone mapping, and fits log(realtime / baked) per baked
// group and colour channel as a low polynomial over the room. Writes `fit` into baked-room.json.
//
// Usage: POKER_APP_URL=http://localhost:3477 node scripts/calibrate-baked-room.mjs [--dry]
import { chromium } from '@playwright/test'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'

const appUrl = process.env.POKER_APP_URL ?? 'http://localhost:3000'
const manifestFile = 'public/models/room/baked-room.json'
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
const W = 960
const H = 540
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const lock = process.env.PERF_LOCK
if (lock) {
  while (existsSync(lock) && Date.now() - statSync(lock).mtimeMs < 10 * 60000) await sleep(3000)
  writeFileSync(lock, 'calibrate-baked-room')
  process.on('exit', () => rmSync(lock, { force: true }))
}
process.on('unhandledRejection', error => { console.error(error); process.exit(1) })
setTimeout(() => process.exit(1), 280_000)

const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
async function capture(pin) {
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage()
  await page.addInitScript(({ id, want, party }) => {
    const Native = window.WebSocket
    function Patched(url, protocols) {
      const next = typeof url === 'string' ? url.replace('localhost:1999', party).replace(/(\/part(?:y|ies)\/[^/]+\/)1(\?|$)/i, `$1${id}$2`) : url
      return protocols === undefined ? new Native(next) : new Native(next, protocols)
    }
    Patched.prototype = Native.prototype
    for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Patched[key] = Native[key]
    window.WebSocket = Patched
    window.__pokerBakedFit = false
    localStorage.setItem('poker-night:render-pin', want)
  }, { id: `calib${Math.random().toString(36).slice(2, 8)}`, want: pin, party: process.env.PARTY ?? 'localhost:1999' })
  page.on('pageerror', error => console.log('page:', error.message.slice(0, 200)))
  page.on('console', message => { if (message.type() === 'error') console.log('page:', message.text().slice(0, 300)) })
  await page.goto(`${appUrl}/room/1`, { waitUntil: 'load', timeout: 200000 })
  await page.getByPlaceholder('e.g. PhilIvey').fill('Calib')
  await page.getByRole('button', { name: 'Enter Room' }).click()
  await page.waitForFunction(baked => {
    const stage = document.querySelector('.desktop-3d-stage')
    return stage?.dataset.sceneReady === 'true' && (!baked || stage.dataset.bakedRoom === 'on')
  }, pin === '2.0', { timeout: 150000 })
  await sleep(6000)
  const result = await page.evaluate(({ width, height, roots, groups, baked }) => {
    const runtime = document.querySelector('.desktop-3d-stage').__pokerRuntime
    const { renderer, scene, camera, postFx } = runtime
    runtime.pause()
    // Only the static room: the people, cards, hands and chips are lit the same way in both.
    for (const child of scene.children) {
      if (child.isLight || roots.includes(child.name) || child.name === 'baked-room' || child.isObject3D && child.type === 'Object3D') continue
      child.visible = false
    }
    const target = postFx.composer.renderTarget1.clone()
    target.depthTexture = null
    target.depthBuffer = true
    target.texture.type = 1015
    target.setSize(width, height)
    // A stand-in scene with the same children: the room's LinkGuard (shaderWarmup.ts) skips whatever is not linked yet, here we wait for it.
    const stand = new scene.constructor()
    stand.children = scene.children
    stand.background = scene.background
    stand.environment = scene.environment
    stand.environmentIntensity = scene.environmentIntensity
    stand.environmentRotation.copy(scene.environmentRotation)
    stand.fog = scene.fog
    const grab = () => {
      renderer.shadowMap.needsUpdate = true
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(stand, camera)
      const pixels = new Float32Array(width * height * 4)
      renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
      renderer.setRenderTarget(null)
      return pixels
    }
    const encode = pixels => {
      const bytes = new Uint8Array(pixels.buffer)
      let text = ''
      for (let index = 0; index < bytes.length; index += 32768) text += String.fromCharCode(...bytes.subarray(index, index + 32768))
      return btoa(text)
    }
    const colour = encode(grab())
    if (!baked) return { colour }
    // World position in rgb, group number + 1 in alpha; everything else black (but still in the way).
    const Shader = postFx.fxaa.material.constructor
    const shaderFor = id => new Shader({
      vertexShader: 'varying vec3 vAt; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }',
      fragmentShader: `varying vec3 vAt; void main() { gl_FragColor = vec4(vAt, ${id.toFixed(1)}); }`,
      side: 2,
    })
    const nothing = shaderFor(0)
    scene.background = null
    scene.traverse(object => {
      if (!object.isMesh && !object.isPoints && !object.isSprite) return
      const index = object.parent?.name === 'baked-room' ? groups.indexOf(object.name) : -1
      if (index >= 0) object.material = shaderFor(index + 1)
      else if (object.isMesh && !object.isInstancedMesh && !object.material.transparent) object.material = nothing
      else object.visible = false
    })
    renderer.setClearColor(0, 0)
    stand.background = null
    return { colour, where: encode(grab()) }
  }, { width: W, height: H, roots: [...new Set(manifest.groups.flatMap(group => group.members.map(member => member.key.split('/')[0].replace(/#\d+$/, ''))))], groups: manifest.groups.map(group => group.name), baked: pin === '2.0' })
  await page.context().close()
  const decode = text => new Float32Array(new Uint8Array(Buffer.from(text, 'base64')).buffer)
  return { colour: decode(result.colour), where: result.where ? decode(result.where) : null }
}

const live = await capture('1.0')
const baked = await capture('2.0')
const filled = pixels => pixels.reduce((count, value, index) => count + (index % 4 < 3 && value !== 0 ? 1 : 0), 0) / (W * H * 3)
console.log(`drawn: realtime ${filled(live.colour).toFixed(2)}, baked ${filled(baked.colour).toFixed(2)}, positions ${filled(baked.where).toFixed(2)}`)
if (filled(baked.where) < 0.3) { console.error('The positions did not draw: nothing written.', [...new Set(baked.where.filter((_, index) => index % 4 === 3))].slice(0, 9)); process.exit(1) }
await browser.close()

function solve(A, b) {
  const n = b.length
  const M = A.map((row, index) => [...row, b[index]])
  for (let c = 0; c < n; c += 1) {
    let pivot = c
    for (let r = c + 1; r < n; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r
    ;[M[c], M[pivot]] = [M[pivot], M[c]]
    for (let r = 0; r < n; r += 1) {
      if (r === c) continue
      const f = M[r][c] / M[c][c]
      for (let k = c; k <= n; k += 1) M[r][k] -= f * M[c][k]
    }
  }
  return M.map((row, index) => row[n] / row[index])
}

manifest.groups.forEach((group, index) => {
  const rows = []
  for (let pixel = 0; pixel < W * H; pixel += 1) {
    const o = pixel * 4
    if (Math.round(baked.where[o + 3]) !== index + 1) continue
    const [x, y, z] = [Math.max(-1.35, Math.min(1.35, baked.where[o] / 6)), baked.where[o + 1] / 4, baked.where[o + 2] / 6]
    const a = [live.colour[o], live.colour[o + 1], live.colour[o + 2]]
    const b = [baked.colour[o], baked.colour[o + 1], baked.colour[o + 2]]
    if (![...a, ...b].every(value => Number.isFinite(value) && value < 4)) continue
    rows.push({ basis: [1, x, z, x * x, z * z, y, x ** 4], a, b })
  }
  if (rows.length < 60) { delete group.fit; console.log(group.name, group.rep, `${rows.length} px: left as baked`); return }
  const fit = new Array(21).fill(0)
  const before = [0, 0, 0]
  for (let channel = 0; channel < 3; channel += 1) {
    const data = rows.map(row => ({ basis: row.basis, target: Math.log((row.a[channel] + 0.004) / (row.b[channel] + 0.004)), light: Math.min(row.a[channel] + row.b[channel], 0.6) + 0.01 }))
    before[channel] = Math.exp(data.reduce((sum, row) => sum + row.target * row.light, 0) / data.reduce((sum, row) => sum + row.light, 0))
    let solution = new Array(7).fill(0)
    for (let round = 0; round < 6; round += 1) {
      const A = Array.from({ length: 7 }, () => new Array(7).fill(0))
      const rhs = new Array(7).fill(0)
      let total = 0
      for (const row of data) {
        const miss = row.target - row.basis.reduce((sum, value, k) => sum + value * solution[k], 0)
        // Edges, posters and highlights that do not line up count little.
        const weight = row.light / (1 + (round ? (miss / 0.25) ** 2 : 0))
        total += weight
        for (let i = 0; i < 7; i += 1) {
          rhs[i] += weight * row.basis[i] * row.target
          for (let j = 0; j < 7; j += 1) A[i][j] += weight * row.basis[i] * row.basis[j]
        }
      }
      for (let i = 1; i < 7; i += 1) A[i][i] += total * 0.002
      solution = solve(A, rhs)
    }
    for (let i = 0; i < 7; i += 1) fit[i * 3 + channel] = Math.round(solution[i] * 1000) / 1000
  }
  group.fit = fit
  console.log(group.name, group.rep, `${rows.length} px, realtime/baked was`, before.map(value => value.toFixed(2)).join(' '))
})
if (!process.argv.includes('--dry')) writeFileSync(manifestFile, `${JSON.stringify(manifest)}\n`)
process.exit(0)
