// Shoots the landing page's still pictures (components/landing-d/stills) from
// its own live 3D room. Run it after anything in that room's look changes.
//
//   npx next build && npx next start -p 3493
//   node scripts/capture-landing-still.mjs http://localhost:3493
//
// The wide still goes through a wider window than any screen (STILL_WINDOW in
// components/landing-d/stillPlacement.ts), so the page can line it up under the
// live view at every size. All chairs are shot open. Needs a real GPU.
//
// LOOK at the pictures before committing them: the TV is frozen on whatever
// random story was up, and it becomes the first thing every visitor sees.
// Run it again until the headline is one you want there.
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import sharp from 'sharp'

const base = process.argv[2] ?? 'http://localhost:3000'
const out = 'components/landing-d/stills'
mkdirSync(out, { recursive: true })

const SHOTS = [
  { name: 'desk', width: 2000, height: 1000, scale: 1.4, window: { top: 0.5, bottom: -0.5 } },
  { name: 'tall', width: 390, height: 844, scale: 3, window: null },
]
/** The still as a few hundred bytes of blur, for the moment before it arrives. */
const blurOf = async png => `url('data:image/webp;base64,${(await sharp(png).resize(24).blur(0.8).webp({ quality: 40 }).toBuffer()).toString('base64')}')`
const EMPTY_TABLE = { seated: 0, humans: 0, inHand: false, handNumber: 0, seats: Array(8).fill('open'), seatNames: Array(8).fill(null) }

const blurs = {}
for (const shot of SHOTS) {
  const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] })
  try {
    const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: shot.scale, reducedMotion: 'reduce' })
    await page.route('**/parties/**', route => route.fulfill({ json: EMPTY_TABLE, headers: { 'access-control-allow-origin': '*' } }))
    await page.addInitScript(window => { globalThis.__landingStill = window }, shot.window)
    await page.goto(`${base}/?scene=3d`)
    await page.waitForSelector('[data-scene-ready]', { state: 'attached', timeout: 60000 })
    // Only the room: no scrim, hint or tags (the page draws those itself).
    await page.addStyleTag({ content: '.ld-scrim, .ld-hint, .ld-spots, .ld-scene > div > div { display: none !important }' })
    await page.waitForTimeout(3000)
    const png = await page.screenshot()
    if (process.env.KEEP_PNG) await sharp(png).toFile(`${process.env.KEEP_PNG}/${shot.name}.png`)
    blurs[shot.name] = await blurOf(png)
    const write = async (file, width, format, options) => {
      const { size } = await sharp(png).resize(width)[format](options).toFile(`${out}/${file}`)
      console.log(file, width, `${Math.round(size / 1024)} KB`)
    }
    if (shot.name === 'desk') {
      await write('desk.avif', 2000, 'avif', { quality: 50, effort: 7 })
      await write('desk-2x.avif', 2800, 'avif', { quality: 46, effort: 7 })
      await write('desk.webp', 2000, 'webp', { quality: 62, effort: 6 })
    } else {
      await write('tall.avif', 1000, 'avif', { quality: 50, effort: 7 })
      await write('tall.webp', 1000, 'webp', { quality: 62, effort: 6 })
    }
  } finally {
    await browser.close()
  }
}

writeFileSync(`${out}/placeholder.css`, `/* Written by scripts/capture-landing-still.mjs: the stills, 24 pixels wide. */
.ld-still {
  background-image: ${blurs.desk};
}

@media (max-aspect-ratio: 3 / 4) {
  .ld-still {
    background-image: ${blurs.tall};
  }
}
`)
