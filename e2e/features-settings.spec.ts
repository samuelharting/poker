import { expect, test } from '@playwright/test'
import {
  addBots,
  appUrl,
  closeAll,
  closeSettings,
  createTable,
  fillHydrated,
  joinByCode,
  newPlayer,
  openSettings,
  openSettingsTab,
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
    test('table view, card colors, sound, game setup, rules and avatar', async ({ browser }) => {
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
        const view3d = menu.locator('[data-table-view="3d"]')
        const view2d = menu.locator('[data-table-view="2d"]')
        if (viewport === 'mobile') {
          await expect(view3d).toBeDisabled()
          await expect(menu.getByText('3D needs a bigger screen.')).toBeVisible()
        } else {
          await view2d.click()
          await expect(tableScene(page)).toHaveAttribute('data-layout', '2d')
          await view3d.click()
          await expect(view3d).toHaveAttribute('aria-pressed', 'true')
        }

        // Cards: 2-color / 4-color suits.
        await menu.getByRole('button', { name: '4-color suits' }).click()
        await expect(tableScene(page)).toHaveAttribute('data-suit-colors', 'four')
        await expect(menu.getByRole('button', { name: '4-color suits' })).toHaveAttribute('aria-pressed', 'true')
        await menu.getByRole('button', { name: '2-color suits' }).click()
        await expect(tableScene(page)).toHaveAttribute('data-suit-colors', 'two')

        // Sound: mute / sound on / volume + the HUD mute toggle stays in sync.
        await openSettingsTab(page, 'Sound')
        await setSwitch(menu, 'Table sounds', false)
        await expect(visible(page.getByRole('button', { name: 'Unmute table sounds' })).first()).toBeVisible()
        await setSwitch(menu, 'Table sounds', true)
        await menu.getByLabel('Table sound volume').fill('30')
        await expect(menu.getByText('Volume 30%')).toBeVisible()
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
        const reopened = await openSettingsTab(page, 'Game rules')
        await expect(reopened.getByLabel('Small blind')).toHaveValue('25')
        await expect(reopened.getByLabel('Big blind')).toHaveValue('50')
        await expect(reopened.getByLabel('Starting stack')).toHaveValue('5000')
        await expect(reopened.getByLabel('Turn timer (seconds)')).toHaveValue('45')
        await expect(settingSwitch(reopened, 'Rabbit hunting')).toHaveAttribute('aria-checked', 'true')
        await expect(settingSwitch(reopened, '7-2 bounty')).toHaveAttribute('aria-checked', 'true')

        // A too-small buy-in is clamped to 10 big blinds before it is sent.
        await reopened.getByLabel('Starting stack').fill('100')
        await reopened.getByRole('button', { name: 'Save table settings' }).click()
        await waitForSnapshot(host, state => state.startingStack === 500, 'buy-in clamped to 10 BB')

        // My avatar: change the idle tell, save, and see it on the server.
        const avatar = await openSettingsTab(page, 'My avatar')
        const tellGroup = avatar.locator('fieldset', { hasText: 'Idle tell' }).first()
        const inactiveTell = tellGroup.locator('button[aria-pressed="false"]').first()
        const tellOption = await inactiveTell.getAttribute('data-option')
        await inactiveTell.click()
        await expect(avatar.getByText('Previewing unsaved changes.')).toBeVisible()
        await avatar.getByRole('button', { name: 'Save avatar' }).click()
        await expect(avatar.getByRole('button', { name: 'Avatar saved' })).toBeDisabled()
        await waitForSnapshot(host, (state, tap) => (
          state.lobbyPlayers.find((player: { id: string }) => player.id === tap.yourId)?.avatar?.idleTell === tellOption
        ), 'avatar idle tell saved on the server')

        // Leave game (in the menu header) returns home and forgets the seat.
        const general = await openSettings(page)
        await general.getByRole('button', { name: 'Leave game' }).click()
        await expect(page).toHaveURL(new RegExp(`^${appUrl}/?$`), { timeout: 30_000 })
      } catch (error) {
        await snap(host.page, `settings-${viewport}-failure`)
        throw error
      } finally {
        await closeAll(players)
      }
    })

    test('players tab: bots, chips, spectator rail, kick, fill seats; guests cannot manage', async ({ browser }) => {
      const host = await newPlayer(browser, `Boss${viewport === 'desktop' ? 'D' : 'M'}`, viewport)
      const guest = await newPlayer(browser, `Rail${viewport === 'desktop' ? 'D' : 'M'}`, otherViewport(viewport))
      const players = [host, guest]
      try {
        const { roomCode } = await createTable(host)
        await joinByCode(guest, roomCode)
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '2')

        // Guest sees read-only settings and roster.
        const guestMenu = await openSettingsTab(guest.page, 'Table rules')
        await expect(guestMenu.getByText('Only the host can change these.')).toBeVisible()
        await expect(guestMenu.getByRole('button', { name: 'Save table settings' })).toHaveCount(0)
        await expect(guestMenu.getByRole('tab', { name: 'Table tools' })).toHaveCount(0)
        await guestMenu.getByRole('tab', { name: /^Players \(\d+\)/ }).click()
        await expect(guestMenu.getByText('Only the host can manage players.')).toBeVisible()
        await expect(guestMenu.getByRole('button', { name: 'Add chips' })).toHaveCount(0)
        await closeSettings(guest.page)
        await expect(visible(guest.page.getByRole('button', { name: 'Add bot', exact: true }))).toHaveCount(0)

        // Add bot.
        await addBots(host.page, 'Add bot')
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '3')
        await waitForSnapshot(host, state => state.players.some((p: { isBot?: boolean }) => p.isBot), 'bot seated')
        const botName: string = host.tap.snapshot.players.find((p: { isBot?: boolean }) => p.isBot).nickname

        const roster = await openSettingsTab(host.page, 'Players')
        const botRow = roster.locator('.settings-player-row').filter({ hasText: botName })
        await expect(botRow).toContainText('Bot')
        await expect(botRow).toContainText('$1,000')

        // Add / remove chips.
        await botRow.getByLabel('Chip amount').fill('250')
        await botRow.getByRole('button', { name: `Add $250 chips to ${botName}` }).click()
        await expect(botRow).toContainText('$1,250')
        await botRow.getByRole('button', { name: `Remove $250 chips from ${botName}` }).click()
        await expect(botRow).toContainText('$1,000')

        // Spectate / seat.
        await botRow.getByRole('button', { name: `Move ${botName} to spectator mode` }).click()
        await expect(botRow).toContainText('Spectator')
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '2')
        await botRow.getByRole('button', { name: `Seat ${botName}` }).click()
        await expect(botRow).toContainText('Seated')
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '3')

        // Kick.
        await botRow.getByRole('button', { name: `Kick ${botName} from the table` }).click()
        await expect(roster.locator('.settings-player-row').filter({ hasText: botName })).toHaveCount(0)
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '2')

        // Move the guest to the rail; the guest takes their seat back from the spectator rail.
        const guestRow = roster.locator('.settings-player-row').filter({ hasText: guest.name })
        await guestRow.getByRole('button', { name: `Move ${guest.name} to spectator mode` }).click()
        await expect(guestRow).toContainText('Spectator')
        await closeSettings(host.page)
        await expect(tableScene(guest.page)).toHaveAttribute('data-player-count', '1')
        const takeSeat = visible(guest.page.getByRole('button', { name: 'Take seat' })).first()
        await expect(takeSeat).toBeVisible()
        await takeSeat.click()
        await expect(tableScene(guest.page)).toHaveAttribute('data-player-count', '2')

        // Fill seats puts bots in every open chair.
        await addBots(host.page, 'Fill seats')
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '8')
        await expect(visible(host.page.getByRole('button', { name: 'Add bot', exact: true }))).toHaveCount(0)

        // Kick the human guest.
        const roster2 = await openSettingsTab(host.page, 'Players')
        await roster2.getByRole('button', { name: `Kick ${guest.name} from the table` }).click()
        await expect(roster2.locator('.settings-player-row').filter({ hasText: guest.name })).toHaveCount(0)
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

test('landing join validates the room code and nickname', async ({ browser }) => {
  const player = await newPlayer(browser, 'Validator', 'mobile')
  try {
    await player.page.goto(appUrl, { waitUntil: 'domcontentloaded' })
    await expect(async () => {
      await player.page.getByRole('tab', { name: 'Join' }).click()
      await player.page.getByRole('button', { name: 'Join Table' }).click()
      await expect(player.page.locator('.entry-error')).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 60_000 })
    await expect(player.page.locator('.entry-error')).toHaveText('Please enter a valid room code')
    await fillHydrated(player.page.getByLabel('Room code'), 'ABC234')
    await player.page.getByRole('button', { name: 'Join Table' }).click()
    await expect(player.page.locator('.entry-error')).toHaveText('Please enter your nickname')
    await player.page.getByRole('tab', { name: 'Create' }).click()
    await player.page.getByRole('button', { name: 'Create Table' }).click()
    await expect(player.page.locator('.entry-error')).toHaveText('Please enter your nickname')
  } finally {
    await closeAll([player])
  }
})
