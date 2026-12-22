import { expect, test, type Page } from '@playwright/test'
import {
  clickStartGame,
  closeAll,
  closeSettings,
  createTable,
  joinTable,
  newPlayer,
  saveTableSettings,
  tableScene,
  visible,
  waitForPhase,
  waitForSnapshot,
  type ViewportName,
} from './helpers'

// Where the hand's name shows while you look: over the cards on the desktop
// table, in your seat box on the tall 2D (phone) table.
const HAND_NAME = '.own-hand-strength, .mobile-hero-seat-status.is-hand'

/**
 * 'hidden' when no face of the hero's hole cards is drawn by the page:
 * - 2D cards: every card's back fully covers its face (the cover is opaque,
 *   unclipped, unmoved and as large as the face).
 * - Desktop with 3D hands (`data-hero-cards3d` on the scene): the flat cards
 *   are not painted at all (the 3D hands draw the cards in the room), so
 *   every slot, face included, must be fully transparent.
 * Checked on the drawn result (opacity, clip, transform, rect), not on aria-hidden.
 */
function heroFacesHidden(page: Page) {
  return page.evaluate(() => {
    const row = [...document.querySelectorAll('.own-card-row[data-peek]')]
      .find(el => (el as HTMLElement).offsetParent) as HTMLElement | undefined
    if (!row) return 'no card row'
    const slots = [...row.querySelectorAll('.own-card-slot')]
    if (slots.length !== 2) return `expected 2 cards, saw ${slots.length}`
    const opacityChain = (el: Element | null) => {
      let value = 1
      for (let node = el; node && node !== row.parentElement; node = node.parentElement) {
        value *= Number(getComputedStyle(node).opacity)
      }
      return value
    }
    if (row.closest('.table-scene')?.getAttribute('data-hero-cards3d') === 'true') {
      for (const slot of slots) {
        const face = slot.querySelector('.own-card-peek-face')
        if (opacityChain(slot) > 0.01 || (face && opacityChain(face) > 0.01)) return 'flat face painted under 3D hands'
      }
      return 'hidden'
    }
    for (const slot of slots) {
      const face = slot.querySelector('.own-card-peek-face')
      const cover = slot.querySelector('.own-card-cover')
      if (!face || !cover) return 'missing face or cover'
      const style = getComputedStyle(cover)
      if (style.display === 'none' || style.visibility === 'hidden') return 'cover not drawn'
      if (opacityChain(cover) < 0.99) return `cover opacity ${opacityChain(cover)}`
      if (style.transform !== 'none') {
        const m = new DOMMatrix(style.transform)
        if (Math.abs(m.a - 1) > 0.01 || Math.abs(m.d - 1) > 0.01 || Math.abs(m.b) > 0.01 || Math.abs(m.c) > 0.01 ||
          Math.abs(m.e) > 0.5 || Math.abs(m.f) > 0.5 || !m.is2D) return `cover moved: ${style.transform}`
      }
      if (style.clipPath !== 'none' && !/^inset\(0px( round [^)]*)?\)$/.test(style.clipPath)) return `cover clipped: ${style.clipPath}`
      const f = face.getBoundingClientRect()
      // The face stands edge-on until the card is turned over: there is nothing to see.
      if (f.width < 1) continue
      const c = cover.getBoundingClientRect()
      if (c.left > f.left + 1 || c.top > f.top + 1 || c.right < f.right - 1 || c.bottom < f.bottom - 1) return 'cover smaller than face'
    }
    return 'hidden'
  })
}

/** True while the desktop 3D hands draw the hero's cards (the flat row is not painted). */
function heroCards3d(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('.table-scene')]
    .some(el => el.getAttribute('data-hero-cards3d') === 'true'))
}

/**
 * Desktop 3D: whether the 3D room draws the hero as looking at their cards (read only, from the
 * dev runtime on the stage). 'n/a' when there is no 3D room or the runtime is not reachable.
 */
function hero3dPeeking(page: Page) {
  return page.evaluate(() => {
    const stage = document.querySelector('.desktop-3d-stage') as
      (Element & { __pokerRuntime?: { seats?: Map<string, { isHero?: boolean; peeking?: boolean }> } }) | null
    const seats = stage?.__pokerRuntime?.seats
    if (!seats || typeof seats.values !== 'function') return 'n/a'
    const hero = [...seats.values()].find(seat => seat.isHero)
    if (!hero || typeof hero.peeking !== 'boolean') return 'n/a'
    return hero.peeking ? 'peeking' : 'idle'
  })
}

for (const viewport of ['desktop', 'mobile'] as ViewportName[]) {
  test(`own cards are dealt face-down, and only a peek shows them, with the eye for the table (${viewport})`, async ({ browser }) => {
    const tag = viewport === 'desktop' ? 'D' : 'M'
    const host = await newPlayer(browser, `PeekHost${tag}`, viewport)
    // A 2D guest: it draws the host's "looking" eye in the DOM, so the test can see it.
    const guest = await newPlayer(browser, `PeekGst${tag}`, 'mobile')
    const players = [host, guest]
    try {
      const { roomUrl } = await createTable(host)
      await joinTable(guest, roomUrl)
      await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '2')
      await saveTableSettings(host.page, { actionTimerSeconds: 60 })
      await closeSettings(host.page)
      // Record every peek mode the hero's cards go through, so a brief face-up
      // moment right after the deal cannot slip between two polls.
      await host.page.evaluate(handName => {
        const w = window as unknown as { __peekModes: string[] }
        w.__peekModes = []
        let queued = false
        const sample = () => {
          if (queued) return
          queued = true
          requestAnimationFrame(() => {
            queued = false
            const row = [...document.querySelectorAll('.own-card-row[data-peek]')]
              .find(el => (el as HTMLElement).offsetParent)
            if (!row) return
            const strength = [...document.querySelectorAll(handName)].some(el => (el as HTMLElement).offsetParent)
            const entry = `${row.getAttribute('data-peek')}:${strength ? 'strength' : 'none'}`
            if (w.__peekModes[w.__peekModes.length - 1] !== entry) w.__peekModes.push(entry)
          })
        }
        new MutationObserver(sample).observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['data-peek', 'class'],
        })
      }, HAND_NAME)
      await clickStartGame(host.page)
      await Promise.all(players.map(player => waitForPhase(player.page, 'in_hand')))
      await waitForSnapshot(host, (_, tap) => tap.me()?.holeCards?.length === 2, 'host dealt in')

      const row = visible(host.page.locator('.own-card-row.is-concealed')).first()
      await expect(row).toBeVisible()
      // Desktop: the tray waits for the 3D deal to land; give the deal time to finish either way.
      await expect.poll(() => host.page.evaluate(() => {
        const area = document.querySelector('.own-hand-area[data-deal-gate]')
        return area?.getAttribute('data-deal-gate') ?? 'none'
      })).not.toBe('pending')
      await host.page.waitForTimeout(1500)

      // Freshly dealt: face-down, no hand name, nobody sees you look.
      await expect(row).toHaveAttribute('data-peek', 'idle')
      // Polled: the 3D hands can take over the cards (and fade the flat ones out) at any moment.
      await expect.poll(() => heroFacesHidden(host.page)).toBe('hidden')
      await expect.poll(() => hero3dPeeking(host.page)).not.toBe('peeking')
      await expect(visible(host.page.locator(HAND_NAME))).toHaveCount(0)
      const usesHands3d = await heroCards3d(host.page)
      test.info().annotations.push({ type: 'hero cards', description: usesHands3d ? '3D hands' : '2D cards' })
      const dealModes = await host.page.evaluate(() => (window as unknown as { __peekModes: string[] }).__peekModes)
      expect(dealModes.length).toBeGreaterThan(0)
      expect(dealModes.every(entry => entry === 'idle:none')).toBe(true)
      expect(guest.tap.everPeeking.has(host.tap.yourId)).toBe(false)
      const hostEye = guest.page.locator(`[data-gif-anchor="${host.tap.yourId}"] .mobile-peek-eye`)
      await expect(hostEye).toHaveAttribute('data-on', 'false')

      // Press and hold: the cards show and stay up while held; the table sees the eye.
      const box = await row.boundingBox()
      if (!box) throw new Error('no card row box')
      await host.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await host.page.mouse.down()
      await expect(row).toHaveAttribute('data-peek', 'held')
      // 2D cards: the faces must now be drawn. With 3D hands the faces are drawn in the
      // room, never in the DOM (heroFacesHidden stays 'hidden'); the held state, the hand
      // name and the table's eye below still prove the peek.
      await expect.poll(async () => (await heroCards3d(host.page)) ? 'drawn in 3D' : heroFacesHidden(host.page))
        .not.toBe('hidden')
      if (await heroCards3d(host.page)) await expect.poll(() => hero3dPeeking(host.page)).not.toBe('idle')
      await expect(visible(host.page.locator(HAND_NAME)).first()).toBeVisible()
      await waitForSnapshot(guest, (_, tap) => tap.player(host.tap.yourId)?.isPeeking === true, 'guest sees the host peeking')
      await expect(hostEye).toHaveAttribute('data-on', 'true')
      expect(guest.tap.player(host.tap.yourId)?.holeCards).toBeUndefined()
      await host.page.mouse.up()
      await expect(row).toHaveAttribute('data-peek', 'idle')
      await waitForSnapshot(guest, (_, tap) => !tap.player(host.tap.yourId)?.isPeeking, 'peek cleared on release')
      await expect(hostEye).toHaveAttribute('data-on', 'false')
      await expect.poll(() => heroFacesHidden(host.page)).toBe('hidden')
      await expect.poll(() => hero3dPeeking(host.page)).not.toBe('peeking')
      await expect(visible(host.page.locator(HAND_NAME))).toHaveCount(0)

      // Quick click: a brief squeeze that settles by itself, seen by the table.
      await row.click()
      await expect(row).toHaveAttribute('data-peek', 'quick')
      await waitForSnapshot(guest, (_, tap) => tap.player(host.tap.yourId)?.isPeeking === true, 'guest sees the quick look')
      await expect(row).toHaveAttribute('data-peek', 'idle', { timeout: 3000 })
      await expect.poll(() => heroFacesHidden(host.page)).toBe('hidden')
    } finally {
      await closeAll(players)
    }
  })
}
