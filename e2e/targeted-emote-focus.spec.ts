import { expect, test } from '@playwright/test'
import { closeAll, createTable, newPlayer } from './helpers'

test.setTimeout(120000)

test('targeted emoji panel owns focus and restores it to the invoking player', async ({ browser }) => {
  // The old "Create Table" landing button is gone: each test gets a dev scratch table.
  const host = await newPlayer(browser, 'FocusHost', 'desktop')
  const { page } = host

  try {
    await createTable(host)
    const addBot = page.getByRole('button', { name: 'Add bot' }).filter({ visible: true }).first()
    await expect(addBot).toBeEnabled({ timeout: 60000 })
    await addBot.click()

    const playerTrigger = page.getByRole('button', { name: /Send a reaction to Bot/i }).filter({ visible: true }).first()
    await expect(playerTrigger).toBeVisible({ timeout: 60000 })
    await playerTrigger.focus()
    await playerTrigger.press('Enter')

    const closeButton = page.getByRole('button', { name: 'Close target emote panel' })
    await expect(closeButton).toBeFocused()

    await page.getByRole('button', { name: 'More emojis' }).click()
    const emojiSearch = page.getByPlaceholder('Search emojis', { exact: true })
    await expect(emojiSearch).toBeFocused({ timeout: 30000 })
    await page.keyboard.press('Escape')

    await expect(closeButton).toHaveCount(0)
    await expect(playerTrigger).toBeFocused()

    await playerTrigger.press('Enter')
    await expect(closeButton).toBeFocused()
    await closeButton.click()
    await expect(playerTrigger).toBeFocused()
  } finally {
    await closeAll([host])
  }
})
