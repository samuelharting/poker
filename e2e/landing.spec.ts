import { expect, test } from '@playwright/test'
import { appUrl, closeAll, expectSeated, fillHydrated, newPlayer, tableScene } from './helpers'

// The landing page seats you at the one real table (room 1). These tests only
// check the page and the name memory; the walk to a seat uses a dev scratch
// table through the gate (see createTable / joinTable in helpers.ts).

test('landing: an empty name is refused and nothing scrolls sideways', async ({ browser }) => {
  const player = await newPlayer(browser, `Land${Date.now().toString(36).slice(-4)}`, 'mobile')
  const { page } = player
  try {
    await page.goto(appUrl, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: 'Poker Night', level: 1 })).toBeVisible({ timeout: 60_000 })

    // "Join game" when table 1 already has a game going (then "Start new game" sits under it).
    const primary = page.getByRole('button', { name: /^(Take a seat|Join game)$/ })
    await expect(async () => {
      await primary.click()
      await expect(page.locator('.entry-error')).toHaveText('Please enter your nickname', { timeout: 1_000 })
    }).toPass({ timeout: 60_000 })

    // Nothing on the page scrolls sideways.
    const sideways = await page.evaluate(() => {
      const main = document.querySelector('main.lp')
      return main ? main.scrollWidth > main.clientWidth : true
    })
    expect(sideways).toBe(false)
  } finally {
    await closeAll([player])
  }
})

test('gate: a table link with no saved name asks for one, seats you, and the name is remembered', async ({ browser }) => {
  const player = await newPlayer(browser, `Gate${Date.now().toString(36).slice(-4)}`, 'mobile')
  const { page, name } = player
  try {
    const scratch = `dev-land${Date.now().toString(36)}`
    await page.goto(`${appUrl.replace(/\/$/, '')}/room/${scratch}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: 'Take your seat' })).toBeVisible({ timeout: 60_000 })
    await fillHydrated(page.getByLabel('Your nickname'), name)
    await page.keyboard.press('Enter')
    await expect(tableScene(page)).toBeVisible({ timeout: 60_000 })
    await expectSeated(player)

    // The name is remembered on this device: the landing page offers a one-tap return.
    await page.goto(appUrl, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: new RegExp(`^(Sit down|Join game) as ${name}$`) })).toBeVisible({ timeout: 60_000 })
    await page.getByRole('button', { name: 'Change name' }).click()
    await expect(page.getByLabel('Your nickname')).toBeFocused()
    await expect(page.getByLabel('Your nickname')).toHaveValue(name)
  } finally {
    await closeAll([player])
  }
})
