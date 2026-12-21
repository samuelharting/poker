import { expect, test } from '@playwright/test'
import {
  addBots,
  appUrl,
  closeAll,
  closeSettings,
  createTable,
  joinByCode,
  newPlayer,
  openSettings,
  openMore,
  changeChips,
  removePlayer,
  otherViewport,
  saveTableSettings,
  setSwitch,
  settingSwitch,
  snap,
  tableScene,
  visible,
  waitForSnapshot,
  type Player,
  type ViewportName,
} from './helpers'

for (const viewport of ['desktop', 'mobile'] as ViewportName[]) {
  test.describe(`settings and room controls (${viewport})`, () => {
    test('table view, card colors, sound, game setup and rules', async ({ browser }) => {
      const host = await newPlayer(browser, `Set${viewport === 'desktop' ? 'Desk' : 'Mob'}`, viewport)
      const players: Player[] = [host]
      try {
        // Capture Web Share calls instead of opening a native share sheet.
        await host.page.addInitScript(() => {
          Object.defineProperty(navigator, 'share', {
            configurable: true,
            value: async (data: unknown) => {
              (window as unknown as { __qaShare?: unknown }).__qaShare = data
            },
          })
        })
        await createTable(host)
        const page = host.page

        // Table view: one 3D | 2D choice (phones: 2D only).
        const menu = await openSettings(page)
        const view3d = menu.getByRole('button', { name: '3D', exact: true })
        const view2d = menu.getByRole('button', { name: '2D', exact: true })
        if (viewport === 'mobile') {
          await expect(view3d).toHaveCount(0)
        } else {
          await view2d.click()
          await expect(tableScene(page)).toHaveAttribute('data-layout', '2d')
          await view3d.click()
          await expect(view3d).toHaveAttribute('aria-pressed', 'true')
        }

        // Cards: 2-color / 4 colors.
        await menu.getByRole('button', { name: '4 colors' }).click()
        await expect(tableScene(page)).toHaveAttribute('data-suit-colors', 'four')
        await expect(menu.getByRole('button', { name: '4 colors' })).toHaveAttribute('aria-pressed', 'true')
        await menu.getByRole('button', { name: '2 colors' }).click()
        await expect(tableScene(page)).toHaveAttribute('data-suit-colors', 'two')

        // Sound: mute / sound on / volume + the HUD mute toggle stays in sync.
        await setSwitch(menu, 'Sound', false)
        await expect(visible(page.getByRole('button', { name: 'Unmute table sounds' })).first()).toBeVisible()
        await setSwitch(menu, 'Sound', true)
        await menu.getByLabel('Volume').fill('30')
        await expect(menu.getByLabel('Volume')).toHaveValue('30')
        await closeSettings(page)
        await visible(page.getByRole('button', { name: 'Mute table sounds' })).first().click()
        await expect(visible(page.getByRole('button', { name: 'Unmute table sounds' })).first()).toBeVisible()
        await visible(page.getByRole('button', { name: 'Unmute table sounds' })).first().click()
        await expect(visible(page.getByRole('button', { name: 'Mute table sounds' })).first()).toBeVisible()

        // Game setup: raise the blinds, buy-in, timers and both house rules.
        await saveTableSettings(page, {
          smallBlind: 25,
          bigBlind: 50,
          startingStack: 5000,
          actionTimerSeconds: 45,
          nextHandDelaySeconds: 4,
          rabbitHunting: true,
          sevenTwo: false,
        })
        await waitForSnapshot(host, state => (
          state.smallBlind === 25 &&
          state.bigBlind === 50 &&
          state.startingStack === 5000 &&
          state.actionTimerDuration === 45_000 &&
          state.autoStartDelay === 4_000 &&
          state.rabbitHuntingEnabled === true &&
          state.sevenTwoRuleEnabled === false
        ), 'table settings applied')
        await expect(page.getByText(/\$25\s*\/\s*\$50/).filter({ visible: true }).first()).toBeVisible()
        // Blinds shown on the table itself must follow the new stakes.
        await expect.poll(async () => (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' '))
          .toMatch(/\$?25 ?\/ ?\$?50/)

        // 7-2 bounty: re-enable and customize the percentage.
        await saveTableSettings(page, { sevenTwo: true, bountyPercent: 7.5 })
        await waitForSnapshot(host, state => (
          state.sevenTwoRuleEnabled === true && state.sevenTwoBountyPercent === 7.5
        ), '7-2 bounty settings applied')

        // Settings dialog re-hydrates from the live table values.
        await closeSettings(page)
        const reopened = await openSettings(page)
        await openMore(reopened)
        await expect(reopened.getByLabel('Small blind')).toHaveValue('25')
        await expect(reopened.getByLabel('Big blind')).toHaveValue('50')
        await expect(reopened.getByLabel('Starting stack')).toHaveValue('5000')
        await expect(reopened.getByLabel('Turn time')).toHaveValue('45')
        await expect(settingSwitch(reopened, 'Rabbit hunting')).toHaveAttribute('aria-checked', 'true')
        await expect(reopened.getByLabel('7-2 bounty')).toHaveValue('percent')

        // A too-small buy-in is clamped to 10 big blinds before it is sent.
        await reopened.getByLabel('Starting stack').fill('100')
        await reopened.getByLabel('Starting stack').press('Enter')
        await waitForSnapshot(host, state => state.startingStack === 500, 'buy-in clamped to 10 BB')

        // The table draws the look: a person, a suit and motion styles, for everyone the same.
        const seated = host.tap.snapshot.players.find((p: { nickname: string }) => p.nickname === host.name)
        expect(seated?.avatar).toMatchObject({ person: expect.any(String), outfit: expect.any(Number) })

        // Leave game (in the menu header) returns home and forgets the seat.
        const general = await openSettings(page)
        await general.getByRole('button', { name: 'Leave game' }).click()
        await page.getByRole('dialog', { name: 'Leave the game?' }).getByRole('button', { name: 'Leave', exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`^${appUrl}/?$`), { timeout: 30_000 })
      } catch (error) {
        await snap(host.page, `settings-${viewport}-failure`)
        throw error
      } finally {
        await closeAll(players)
      }
    })

    test('players: bots, chips, remove, fill seats; guests cannot manage', async ({ browser }) => {
      const host = await newPlayer(browser, `Boss${viewport === 'desktop' ? 'D' : 'M'}`, viewport)
      const guest = await newPlayer(browser, `Rail${viewport === 'desktop' ? 'D' : 'M'}`, otherViewport(viewport))
      const players = [host, guest]
      try {
        const { roomCode } = await createTable(host)
        await joinByCode(guest, roomCode)
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '2')

        // A guest only has their own settings.
        const guestMenu = await openSettings(guest.page)
        await expect(guestMenu.getByText('Suit colors')).toBeVisible()
        await expect(guestMenu.getByLabel('Small blind')).toHaveCount(0)
        await expect(guestMenu.getByRole('list', { name: 'Players' })).toHaveCount(0)
        await closeSettings(guest.page)
        await expect(visible(guest.page.getByRole('button', { name: 'Add bot', exact: true }))).toHaveCount(0)

        // Add bot.
        await addBots(host.page, 'Add bot')
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '3')
        await waitForSnapshot(host, state => state.players.some((p: { isBot?: boolean }) => p.isBot), 'bot seated')
        const botName: string = host.tap.snapshot.players.find((p: { isBot?: boolean }) => p.isBot).nickname

        // Add / remove chips.
        const stackOf = (state: { players: Array<{ nickname: string; stack: number }> }) => state.players.find(p => p.nickname === botName)?.stack
        await changeChips(host, botName, 250)
        await waitForSnapshot(host, state => stackOf(state) === 1250, 'chips added')
        await changeChips(host, botName, -250)
        await waitForSnapshot(host, state => stackOf(state) === 1000, 'chips taken')

        // Bots: one more, one less, and a named one out.
        const menu = await openSettings(host.page)
        await menu.getByRole('button', { name: 'Add a bot' }).click()
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '4')
        await menu.getByRole('button', { name: 'Remove a bot' }).click()
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '3')
        await removePlayer(host, host.tap.snapshot.players.find((p: { isBot?: boolean }) => p.isBot).nickname)
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '2')

        // Fill seats puts bots in every open chair.
        await addBots(host.page, 'Fill seats')
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '8')
        await expect(visible(host.page.getByRole('button', { name: 'Add bot', exact: true }))).toHaveCount(0)

        // Kick the human guest.
        await removePlayer(host, guest.name)
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '7')
        expect(host.tap.failures).toEqual([])
      } catch (error) {
        await snap(host.page, `players-${viewport}-host-failure`)
        await snap(guest.page, `players-${viewport}-guest-failure`)
        throw error
      } finally {
        await closeAll(players)
      }
    })
  })
}

// Landing page validation lives in e2e/landing.spec.ts (one table, no room code field).
