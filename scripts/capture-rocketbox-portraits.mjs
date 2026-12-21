// Captures the person-picker portraits: each realistic (Rocketbox) player seated in the
// basement light, head and shoulders, as a small WebP in
// public/models/avatars/rocketbox/portraits/<id>.webp (160x200, under 15 KB).
//
// Needs the dev server running (it films the live table) and a full table (8 seated),
// so every person is on screen. Uses headless Chromium only.
//
// usage: node scripts/capture-rocketbox-portraits.mjs [--url http://localhost:3000/room/1] [--only male-adult-18,business-male-05]
//   --only writes just those people and leaves the other portraits as they are.
import { createRequire } from 'node:module'
import { mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(repo, 'package.json'))
const { chromium } = require('@playwright/test')
const sharp = require('sharp')
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index > 0 ? process.argv[index + 1] : fallback
}
const url = arg('url', 'http://localhost:3000/room/1')
const only = (arg('only', '') ?? '').split(',').filter(Boolean)
const outDir = path.join(repo, 'public/models/avatars/rocketbox/portraits')
mkdirSync(outDir, { recursive: true })

const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(60000)
await page.goto(url, { waitUntil: 'domcontentloaded' })
await page.getByPlaceholder('e.g. PhilIvey').fill('Portrait' + Math.floor(Math.random() * 900 + 100))
await page.getByRole('button', { name: /Enter room/i }).click()
await page.waitForSelector('.desktop-3d-stage', { timeout: 90000 })
await page.waitForTimeout(6000)
for (const name of ['Fill seats', 'Start game']) {
  const button = page.getByRole('button', { name })
  if (await button.count()) await button.first().click().catch(() => {})
  await page.waitForTimeout(1500)
}
await page.waitForTimeout(12000)
// Only the 3D canvas in the frame (no name plates, cards or panels over the faces).
await page.addStyleTag({ content: 'body * { visibility: hidden !important } canvas { visibility: visible !important }' })
// Calm faces and bodies for the portrait.
await page.evaluate(() => { window.__animQuiet = true })

const seats = await page.evaluate(() => {
  const runtime = document.querySelector('.desktop-3d-stage').__pokerRuntime
  const list = []
  for (const [, seat] of runtime.seats) {
    const head = seat.avatar && seat.avatar.bones.get('Head')
    const person = seat.avatarProfile && seat.avatarProfile.realisticPerson
    if (!head || !person || !seat.avatar.path.includes(person)) continue
    const p = head.getWorldPosition(new head.position.constructor())
    list.push({ person, head: [p.x, p.y, p.z] })
  }
  return list
})
const done = new Set()
for (const { person, head } of seats) {
  if (done.has(person)) continue
  if (only.length && !only.includes(person)) continue
  const [x, y, z] = head
  const len = Math.hypot(x, z) || 1
  const fx = -x / len
  const fz = -z / len
  const camera = { position: [x + fx * 2.7, y + 0.2, z + fz * 2.7], lookAt: [x, y + 0.02, z], fov: 30 }
  await page.evaluate(c => {
    window.__dbgCam = c
    if (!window.__dbgTimer) window.__dbgTimer = setInterval(() => {
      const runtime = document.querySelector('.desktop-3d-stage')?.__pokerRuntime
      if (runtime) runtime.debugCamera = window.__dbgCam
      // (Layers, not visible: the room sets visible itself every frame.)
      // Your own hands hang in front of this camera: out of the picture.
      runtime?.scene.traverse(object => { if (/^first-person/.test(object.name)) object.traverse(part => part.layers.disableAll()) })
    }, 30)
  }, camera)
  await page.waitForTimeout(1600)
  // A 4:5 crop round the screen centre (head and shoulders at this framing).
  const shot = await page.screenshot({ type: 'png', clip: { x: 1440 / 2 - 260, y: 900 / 2 - 345, width: 520, height: 650 } })
  const file = path.join(outDir, `${person}.webp`)
  let quality = 72
  for (;;) {
    await sharp(shot).resize(160, 200).webp({ quality, effort: 6 }).toFile(file)
    if (statSync(file).size <= 15000 || quality <= 40) break
    quality -= 8
  }
  console.log(`${person}: ${statSync(file).size} bytes (q${quality})`)
  done.add(person)
}
const missing = (only.length ? only : ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05']).filter(id => !done.has(id))
if (missing.length) console.warn('Not seated, no portrait:', missing.join(', '))
await page.evaluate(() => { window.__animQuiet = false })
await browser.close()
