// Dumps the static room of a live tier-0 room for the lightmap bake (see build-baked-room.mjs).
//
//   node scripts/blender/dump-static-room.mjs <out dir> [--app http://localhost:3456] [--lock <lock file>]
//
// Opens a fresh dev room in headless Chromium (the dev server must be running),
// waits for the basement to be built, and writes:
//   meta.json   every mesh: scene path key, vertex counts, material, owner group, world matrix
//   geo.json    + geo.bin: vertex data of the frozen (static), visible meshes
//   scene.json  the stage lights, camera, exposure and fog
// --lock: a file shared with other headless-browser jobs; waited for, taken, removed.
import { createRequire } from 'node:module'
import { existsSync, writeFileSync, rmSync, statSync, readFileSync, mkdirSync } from 'node:fs'
import { execSync } from 'node:child_process'
const { chromium } = createRequire(import.meta.url)('@playwright/test')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const outDir = process.argv[2]
const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback }
const APP = option('app', 'http://localhost:3456')
const LOCK = option('lock', null)
mkdirSync(outDir, { recursive: true })
const freeGb = () => Number(execSync('powershell -NoProfile -c "(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB"').toString().trim())
for (let i = 0; LOCK; i += 1) {
  const locked = existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 20 * 60000
  const gb = locked ? 0 : freeGb()
  if (!locked && gb > 5) break
  if (i % 12 === 0) console.log(locked ? `waiting for lock: ${readFileSync(LOCK, 'utf8').trim()}` : `waiting for RAM: ${gb.toFixed(1)} GB free`)
  await sleep(5000)
}
const owner = `room bake dump ${new Date().toISOString()}`
if (LOCK) writeFileSync(LOCK, `${owner}\n`)
const release = () => { if (!LOCK) return; try { if (readFileSync(LOCK, 'utf8').trim() === owner) rmSync(LOCK) } catch {} }
process.on('exit', release)
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  await page.addInitScript(() => { window.__pokerLowEndOff = true })
  await page.goto(`${APP}/room/dev-bake-${Math.random().toString(36).slice(2, 7)}`, { waitUntil: 'load', timeout: 240000 })
  const nameBox = page.getByPlaceholder('e.g. PhilIvey')
  if (await nameBox.waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false)) {
    await nameBox.fill('Bake'); await page.getByRole('button', { name: 'Enter Room' }).click()
  }
  await page.waitForFunction(() => document.querySelector('[data-scene-ready="true"]'), null, { timeout: 240000 })
  await sleep(6000)
  const meta = await page.evaluate(() => {
    const rt = document.querySelector('.desktop-3d-stage').__pokerRuntime
    const scene = rt.scene
    const toggles = new Set(['theme-decor', 'lounge-decor', 'framed-poster', 'art-deco-wall-sconce', 'pendant-lamp', 'neon-sign', 'back-bar-bottles', 'back-bar-mirror', 'back-bar-shelves', 'wall-pilasters', 'coffered-ceiling', 'gallery-prints', 'lamp-halos-and-washes', 'carpet-light-pool'])
    const keyOf = o => {
      const parts = []
      for (let x = o; x && x !== scene; x = x.parent) {
        const p = x.parent
        if (p === scene && x.name) { let k = 0; for (const c of scene.children) { if (c === x) break; if (c.name === x.name) k++ } parts.push(k ? `${x.name}#${k}` : x.name) }
        else parts.push(`${x.name || '_'}.${p ? p.children.indexOf(x) : 0}`)
      }
      return parts.reverse().join('/')
    }
    const avg = tex => {
      if (!tex || !tex.image) return null
      const img = tex.image
      try {
        let data, w, h
        if (img.data && img.width) { data = img.data; w = img.width; h = img.height }
        else {
          const c = document.createElement('canvas'); c.width = 32; c.height = 32
          const g = c.getContext('2d'); g.drawImage(img, 0, 0, 32, 32); data = g.getImageData(0, 0, 32, 32).data; w = 32; h = 32
        }
        const n = w * h, stride = Math.max(1, Math.floor(n / 4096)), ch = data.length / n
        const s = [0, 0, 0]; let k = 0
        const lin = v => tex.colorSpace === 'srgb' ? (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) : v
        const scale = data instanceof Uint8Array || data instanceof Uint8ClampedArray ? 255 : 1
        for (let i = 0; i < n; i += stride) { for (let j = 0; j < 3; j++) s[j] += lin(data[i * ch + Math.min(j, ch - 1)] / scale); k++ }
        return s.map(v => v / k)
      } catch (e) { return 'err:' + e.message }
    }
    const out = []
    window.__bakeMeshes = []
    scene.updateMatrixWorld(true)
    scene.traverse(o => {
      if (!o.isMesh) return
      let frozen = true, visible = true, owner = null
      for (let x = o; x; x = x.parent) { if (x.matrixAutoUpdate) frozen = false; if (!x.visible) visible = false; if (!owner && toggles.has(x.name)) owner = x.name }
      const m = o.material, g = o.geometry
      const mats = Array.isArray(m) ? m : [m]
      const info = {
        key: keyOf(o), name: o.name, type: o.type, frozen, visible, owner,
        instanced: Boolean(o.isInstancedMesh), skinned: Boolean(o.isSkinnedMesh), count: o.count,
        verts: g.attributes.position?.count ?? 0, index: g.index?.count ?? 0,
        attrs: Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => [k, [a.itemSize, a.normalized, a.array.constructor.name, Boolean(a.isInterleavedBufferAttribute)]])),
        groups: g.groups.length, castShadow: o.castShadow, receiveShadow: o.receiveShadow, renderOrder: o.renderOrder,
        mats: mats.map(mm => ({
          uuid: mm.uuid, type: mm.type, name: mm.name, color: mm.color ? [mm.color.r, mm.color.g, mm.color.b] : null,
          map: mm.map ? { uuid: mm.map.uuid, avg: avg(mm.map), channel: mm.map.channel, repeat: [mm.map.repeat.x, mm.map.repeat.y] } : null,
          vertexColors: mm.vertexColors, transparent: mm.transparent, opacity: mm.opacity, blending: mm.blending, depthWrite: mm.depthWrite, side: mm.side, alphaTest: mm.alphaTest,
          emissive: mm.emissive ? [mm.emissive.r, mm.emissive.g, mm.emissive.b] : null, emissiveIntensity: mm.emissiveIntensity,
          emissiveMap: mm.emissiveMap ? avg(mm.emissiveMap) : null, toneMapped: mm.toneMapped,
          custom: Boolean(mm.onBeforeCompile && mm.onBeforeCompile.toString() !== 'onBeforeCompile(){}' && String(mm.onBeforeCompile).length > 30),
          ud: Object.keys(mm.userData || {}), fog: mm.fog, aoMap: Boolean(mm.aoMap), lightMap: Boolean(mm.lightMap), alphaMap: Boolean(mm.alphaMap),
        })),
        matrix: o.matrixWorld.elements.slice(),
      }
      info.id = out.length
      out.push(info)
      window.__bakeMeshes.push(o)
    })
    return out
  })
  writeFileSync(`${outDir}/meta.json`, JSON.stringify(meta))
  console.log('meshes', meta.length)
  // Geometry for frozen, visible, plain meshes.
  const want = meta.filter(m => m.frozen && m.visible && !m.instanced && !m.skinned).map(m => m.id)
  const chunks = []
  let offset = 0
  const geo = {}
  for (let i = 0; i < want.length; i += 40) {
    const part = await page.evaluate(ids => ids.map(id => {
      const o = window.__bakeMeshes[id], g = o.geometry
      const enc = (a, n) => {
        if (!a) return null
        let arr
        if (a.isInterleavedBufferAttribute || a.normalized || !(a.array instanceof Float32Array)) {
          arr = new Float32Array(a.count * a.itemSize)
          for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) arr[i * a.itemSize + j] = a.getComponent ? a.getComponent(i, j) : [a.getX, a.getY, a.getZ, a.getW][j].call(a, i)
        } else arr = a.array.slice(0, a.count * a.itemSize)
        const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)
        let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768))
        return { b64: btoa(s), itemSize: a.itemSize, type: 'f32' }
      }
      let index = null
      if (g.index) {
        const arr = new Uint32Array(g.index.count); for (let i = 0; i < arr.length; i++) arr[i] = g.index.getX(i)
        const u8 = new Uint8Array(arr.buffer); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768))
        index = { b64: btoa(s), type: 'u32' }
      }
      return { id, position: enc(g.attributes.position), normal: enc(g.attributes.normal), uv: enc(g.attributes.uv), color: enc(g.attributes.color), index, groups: g.groups, drawRange: [g.drawRange.start, g.drawRange.count] }
    }), want.slice(i, i + 40))
    for (const p of part) {
      const entry = { drawRange: p.drawRange, groups: p.groups }
      for (const k of ['position', 'normal', 'uv', 'color', 'index']) {
        if (!p[k]) continue
        const buf = Buffer.from(p[k].b64, 'base64')
        entry[k] = { offset, length: buf.length, itemSize: p[k].itemSize, type: p[k].type }
        chunks.push(buf); offset += buf.length
      }
      geo[p.id] = entry
    }
  }
  writeFileSync(`${outDir}/geo.json`, JSON.stringify(geo))
  writeFileSync(`${outDir}/geo.bin`, Buffer.concat(chunks))
  console.log('bin MB', (offset / 1e6).toFixed(1))
  // Camera and light state (for matching the bake).
  const cam = await page.evaluate(() => {
    const rt = document.querySelector('.desktop-3d-stage').__pokerRuntime
    const L = rt.lights
    const light = l => ({ type: l.type, color: [l.color.r, l.color.g, l.color.b], intensity: l.intensity, distance: l.distance, decay: l.decay, angle: l.angle, penumbra: l.penumbra, position: l.getWorldPosition(new l.position.constructor()).toArray(), target: l.target ? l.target.getWorldPosition(new l.position.constructor()).toArray() : null, visible: l.visible, ground: l.groundColor ? [l.groundColor.r, l.groundColor.g, l.groundColor.b] : null })
    const all = []
    rt.scene.traverse(o => { if (o.isLight) all.push({ name: o.name, ...light(o) }) })
    return { camera: { position: rt.camera.position.toArray(), quaternion: rt.camera.quaternion.toArray(), fov: rt.camera.fov }, exposure: rt.renderer.toneMappingExposure, envIntensity: rt.scene.environmentIntensity, fog: rt.scene.fog ? { color: rt.scene.fog.color.toArray(), density: rt.scene.fog.density } : null, lights: Object.fromEntries(Object.entries(L).filter(([, v]) => v && v.isLight).map(([k, v]) => [k, light(v)])), allLights: all }
  })
  writeFileSync(`${outDir}/scene.json`, JSON.stringify(cam, null, 1))
} finally { await browser.close(); release() }
