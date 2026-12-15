import { expect, test, type Browser } from '@playwright/test'
import {
  actionButton,
  clickStartGame,
  closeAll,
  closeSettings,
  createTable,
  joinTable,
  newPlayer,
  openTargetPanel,
  openMobileRaise,
  otherViewport,
  saveTableSettings,
  seatRevealedCards,
  snap,
  tableScene,
  visible,
  waitForPhase,
  waitForSnapshot,
  waitForTurn,
  type Player,
  type TableSettingsInput,
  type ViewportName,
} from './helpers'

async function startHeadsUp(
  browser: Browser,
  viewport: ViewportName,
  prefix: string,
  settings: TableSettingsInput
): Promise<{ host: Player; guest: Player }> {
  const tag = viewport === 'desktop' ? 'D' : 'M'
  const host = await newPlayer(browser, `${prefix}Host${tag}`, viewport)
  const guest = await newPlayer(browser, `${prefix}Gst${tag}`, otherViewport(viewport))
  const { roomUrl } = await createTable(host)
  await joinTable(guest, roomUrl)
  await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '2')
  await saveTableSettings(host.page, settings)
  await closeSettings(host.page)
  return { host, guest }
}

/** Size a raise with the viewport's own controls (desktop number input / mobile stepper). */
async function sizeRaise(player: Player, amount: number, bigBlind: number) {
  const page = player.page
  if (player.viewport === 'desktop') {
    // The desktop amount box is a numeric text field (inputMode numeric).
    const input = visible(page.getByRole('textbox', { name: /amount, minimum/ })).first()
    await input.fill(String(amount))
    await expect(actionButton(page, 'raise')).toHaveAttribute('aria-label', `Raise to $${amount.toLocaleString()}`)
    return
  }
  await openMobileRaise(page)
  await visible(page.getByRole('button', { name: 'Min', exact: true })).first().click()
  const minAmount: number = player.tap.snapshot.minRaise
  const steps = Math.round((amount - minAmount) / bigBlind)
  for (let index = 0; index < steps; index += 1) {
    await visible(page.getByRole('button', { name: 'Increase bet' })).first().click()
  }
  await expect(actionButton(page, 'raise')).toContainText(`$${amount.toLocaleString()}`)
}

for (const viewport of ['desktop', 'mobile'] as ViewportName[]) {
  test.describe(`hand flow (${viewport} host)`, () => {
    test('raise, call, check, queued check/fold, bet, fold, show cards, rabbit cards on the board, auto-deal', async ({ browser }) => {
      const { host, guest } = await startHeadsUp(browser, viewport, 'Flow', {
        actionTimerSeconds: 60,
        nextHandDelaySeconds: 20,
        rabbitHunting: true,
      })
      const players = [host, guest]
      try {
        await clickStartGame(host.page)
        await Promise.all(players.map(player => waitForPhase(player.page, 'in_hand')))
        await waitForSnapshot(host, state => state.handNumber === 1 && state.pots !== undefined, 'hand #1 dealt')

        // Both players are dealt two private cards.
        for (const player of players) {
          await waitForSnapshot(player, (_, tap) => tap.me()?.holeCards?.length === 2, 'own hole cards')
          const opponent = player === host ? guest : host
          await waitForSnapshot(player, (_, tap) => tap.player(opponent.tap.yourId)?.holeCards === undefined, 'opponent cards hidden')
        }

        const first = await waitForTurn(players)
        const second = first === host ? guest : host
        // Heads-up: the button posts the small blind and acts first preflop.
        await waitForSnapshot(first, (_, tap) => tap.me()?.isDealer === true && tap.me()?.isSB === true, 'button is the small blind')

        // Pre-action chips toggle for the waiting player (tap again cancels).
        const queue = visible(second.page.locator('[data-pre-action="check_fold"]')).first()
        await expect(queue).toBeVisible()
        await queue.click()
        await expect(queue).toHaveAttribute('aria-pressed', 'true')
        await queue.click()
        await expect(queue).toHaveAttribute('aria-pressed', 'false')

        // Preflop: first raises to $100 with their viewport's sizing control.
        await sizeRaise(first, 100, 20)
        await actionButton(first.page, 'raise').click()
        await waitForSnapshot(first, (state, tap) => state.currentBet === 100 && tap.me()?.lastAction === 'Raised $100', 'raise to $100')

        // Second calls $80.
        await expect.poll(() => second.page.evaluate(() => Boolean(document.querySelector('[data-action="call"]')))).toBe(true)
        if (second.viewport === 'desktop') {
          await expect(actionButton(second.page, 'call')).toHaveAttribute('aria-label', 'Call $80')
        } else {
          await expect(actionButton(second.page, 'call')).toContainText('$80')
        }
        await actionButton(second.page, 'call').click()
        await waitForSnapshot(host, state => state.round === 'flop' && state.communityCards.length === 3, 'flop dealt')
        for (const player of players) {
          await expect(player.page.locator('.community-cards').first()).toHaveAttribute('data-visible-count', '3')
        }

        // Flop: the big blind acts first. The button queues check/fold, which must fire on its own.
        const flopFirst = await waitForTurn(players)
        const flopSecond = flopFirst === host ? guest : host
        expect(flopFirst).toBe(second)
        const queueAgain = visible(flopSecond.page.locator('[data-pre-action="check_fold"]')).first()
        await queueAgain.click()
        await expect(queueAgain).toHaveAttribute('aria-pressed', 'true')
        await actionButton(flopFirst.page, 'check').click()
        await waitForSnapshot(flopSecond, (state, tap) => (
          state.round === 'turn' && state.communityCards.length === 4 && tap.me()?.lastAction === 'Checked'
        ), 'queued check fired on its own and advanced to the turn')
        await expect(visible(flopSecond.page.getByText('Auto-checked')).first()).toBeVisible()

        // Turn: check, then a half-pot bet via quick bet, then fold.
        const turnFirst = await waitForTurn(players)
        const turnSecond = turnFirst === host ? guest : host
        await actionButton(turnFirst.page, 'check').click()
        await expect.poll(() => turnSecond.page.evaluate(() => Boolean(document.querySelector('[data-action="check"]')))).toBe(true)
        if (turnSecond.viewport === 'mobile') await openMobileRaise(turnSecond.page)
        await visible(turnSecond.page.getByRole('button', { name: turnSecond.viewport === 'desktop' ? '1/2 Pot' : '½ Pot', exact: true })).first().click()
        if (turnSecond.viewport === 'desktop') {
          // Nobody has bet the turn yet, so the wager opens as a Bet.
          await expect(actionButton(turnSecond.page, 'raise')).toHaveAttribute('aria-label', 'Bet $100')
        } else {
          await expect(actionButton(turnSecond.page, 'raise')).toContainText('$100')
        }
        await actionButton(turnSecond.page, 'raise').click()
        await expect.poll(() => turnFirst.page.evaluate(() => Boolean(document.querySelector('[data-action="fold"]')))).toBe(true)
        await actionButton(turnFirst.page, 'fold').click()

        const winner = turnSecond
        const loser = turnFirst
        await Promise.all(players.map(player => waitForPhase(player.page, 'between_hands')))
        await waitForSnapshot(host, state => state.winners?.[0]?.playerId === winner.tap.yourId, 'fold winner recorded')

        // Winner chooses which cards to show; the loser sees exactly that.
        const winnerSeat = { id: winner.tap.yourId, name: winner.name }
        if (winner.viewport === 'desktop') {
          const showGroup = visible(winner.page.getByRole('group', { name: 'Choose which cards to reveal after this hand' })).first()
          await expect(showGroup).toBeVisible()
          await showGroup.getByRole('button', { name: 'Show left card' }).click()
          await waitForSnapshot(loser, (_, tap) => tap.player(winnerSeat.id)?.holeCards?.length === 1, 'left card shown')
          await expect(seatRevealedCards(loser, winnerSeat)).toHaveCount(1)
          await showGroup.getByRole('button', { name: 'Show both cards' }).click()
          await waitForSnapshot(loser, (_, tap) => tap.player(winnerSeat.id)?.holeCards?.length === 2, 'both cards shown')
          await expect(seatRevealedCards(loser, winnerSeat)).toHaveCount(2)
          await showGroup.getByRole('button', { name: 'Muck both cards' }).click()
        } else {
          // 2D: one compact Show / Hide toggle beside the hand.
          await visible(winner.page.getByRole('button', { name: 'Show cards', exact: true })).first().click()
          await waitForSnapshot(loser, (_, tap) => tap.player(winnerSeat.id)?.holeCards?.length === 2, 'both cards shown')
          await expect(seatRevealedCards(loser, winnerSeat)).toHaveCount(2)
          await visible(winner.page.getByRole('button', { name: 'Hide cards', exact: true })).first().click()
        }
        await waitForSnapshot(loser, (_, tap) => tap.player(winnerSeat.id)?.holeCards === undefined, 'cards mucked')
        await expect(seatRevealedCards(loser, winnerSeat)).toHaveCount(0)

        // A fold before the river: the rabbit cards are dealt on the board for
        // everyone, on their own. Nobody is asked and there is no button.
        await waitForSnapshot(loser, state => (
          // The hunted streets arrive as rabbitCards; the played board is unchanged.
          state.communityCards.length < 5 &&
          state.communityCards.length + (state.rabbitCards?.length ?? 0) === 5 &&
          state.recentActions.some((line: string) => String(line).startsWith('Rabbit hunt:'))
        ), 'rabbit cards dealt after the fold')
        const played = loser.tap.snapshot.communityCards.length
        for (const player of players) {
          const board = player.page.locator('.community-cards').first()
          await expect(board).toHaveAttribute('data-played-count', String(played))
          await expect(board).toHaveAttribute('data-rabbit-count', String(5 - played))
          await expect(board.locator('.community-card-slot.is-rabbit')).toHaveCount(5 - played)
          await expect(player.page.getByRole('button', { name: 'Rabbit hunt' })).toHaveCount(0)
          await expect(player.page.locator('.rabbit-hunt-dock, .table-rabbit-tag, .mobile-rabbit-tag')).toHaveCount(0)
        }

        // The next hand auto-deals without anyone pressing a button.
        await waitForSnapshot(host, state => state.handNumber === 2 && state.phase === 'in_hand', 'hand #2 auto-dealt', 60_000)
        expect([...host.tap.failures, ...guest.tap.failures]).toEqual([])
      } catch (error) {
        await snap(host.page, `hand-flow-${viewport}-host-failure`)
        await snap(guest.page, `hand-flow-${viewport}-guest-failure`)
        throw error
      } finally {
        await closeAll(players)
      }
    })

    test('reload mid-hand keeps the seat, host role, own cards and opponent privacy', async ({ browser }) => {
      const { host, guest } = await startHeadsUp(browser, viewport, 'Rel', { actionTimerSeconds: 60 })
      const players = [host, guest]
      try {
        await clickStartGame(host.page)
        await waitForSnapshot(host, (_, tap) => tap.me()?.holeCards?.length === 2, 'host dealt in')
        const before = {
          id: host.tap.yourId,
          seat: host.tap.me().seatIndex,
          stack: host.tap.me().stack,
          cards: JSON.stringify(host.tap.me().holeCards),
          token: host.tap.session.reconnectToken,
        }

        host.tap.reset()
        await host.page.reload({ waitUntil: 'domcontentloaded' })
        await waitForSnapshot(host, (_, tap) => tap.session?.yourId === before.id && tap.me()?.holeCards?.length === 2, 'host rejoined same seat')
        expect(host.tap.session.isHost).toBe(true)
        expect(host.tap.session.reconnectToken).toBe(before.token)
        expect(host.tap.me().seatIndex).toBe(before.seat)
        expect(host.tap.me().stack).toBe(before.stack)
        expect(JSON.stringify(host.tap.me().holeCards)).toBe(before.cards)
        expect(host.tap.player(guest.tap.yourId).holeCards).toBeUndefined()
        await expect(tableScene(host.page)).toHaveAttribute('data-phase', 'in_hand')
        await expect(tableScene(host.page)).toHaveAttribute('data-hero-seat', 'true')

        // The rejoined player can still act (or the other player can act on them).
        const actor = await waitForTurn(players, 90_000)
        const legal = (await actor.page.locator('[data-action="check"]').count()) > 0 ? 'check' : 'call'
        // The desktop room re-warms WebGL after a reload; give the click room to land.
        await actionButton(actor.page, legal).click({ timeout: 60_000 })
        await waitForSnapshot(actor, (_, tap) => Boolean(tap.me()?.lastAction), 'post-reload action accepted')
        expect([...host.tap.failures, ...guest.tap.failures]).toEqual([])
      } catch (error) {
        await snap(host.page, `reconnect-${viewport}-host-failure`)
        throw error
      } finally {
        await closeAll(players)
      }
    })

    test('table chat, quick reactions, targeted emotes with emoji search and targeted messages', async ({ browser }) => {
      const tag = viewport === 'desktop' ? 'D' : 'M'
      const host = await newPlayer(browser, `Talk${tag}`, viewport)
      const guest = await newPlayer(browser, `Hear${tag}`, otherViewport(viewport))
      const players = [host, guest]
      try {
        const { roomUrl } = await createTable(host)
        await joinTable(guest, roomUrl)
        await expect(tableScene(host.page)).toHaveAttribute('data-player-count', '2')
        const hostId = host.tap.yourId
        const guestId = guest.tap.yourId

        // Table chat.
        await visible(host.page.getByRole('button', { name: 'Open table chat and reactions' })).first().click()
        const message = `gl all ${Date.now() % 10000}`
        await host.page.getByLabel('Table message').fill(message)
        await host.page.getByLabel('Table message').press('Enter')
        await expect.poll(() => (guest.tap.social?.chatLog ?? []).some((entry: { message: string }) => entry.message === message)).toBe(true)
        await visible(guest.page.getByRole('button', { name: 'Open table chat and reactions' })).first().click()
        await expect(guest.page.locator('.social-dock-messages')).toContainText(message)

        // Quick reaction (thumbs up) lands on the sender's seat for everyone else.
        await host.page.getByRole('button', { name: 'Send thumbs up reaction' }).click()
        await expect.poll(() => (guest.tap.social?.active ?? []).find((entry: { playerId: string }) => entry.playerId === hostId)?.emote).toBe('\u{1F44D}')
        const hostSeatOnGuest = guest.viewport === 'desktop'
          ? guest.page.locator(`[data-seat-player="${hostId}"] .cinematic-seat-reaction`)
          : guest.page.locator('.mobile-edge-social')
        await expect(visible(hostSeatOnGuest).first()).toContainText('\u{1F44D}')
        // Every quick reaction in the dock sends its emoji.
        const quickReactions: Array<[string, string]> = [
          ['wave', '\u{1F44B}'], ['laugh', '\u{1F602}'], ['cool', '\u{1F60E}'], ['skull', '\u{1F480}'],
          ['cry', '\u{1F62D}'], ['angry', '\u{1F621}'], ['middle finger', '\u{1F595}'], ['thumbs up', '\u{1F44D}'],
        ]
        for (const [label, glyph] of quickReactions) {
          await host.page.getByRole('button', { name: `Send ${label} reaction` }).click()
          await expect.poll(() => (guest.tap.social?.active ?? []).find((entry: { playerId: string }) => entry.playerId === hostId)?.emote, { message: label }).toBe(glyph)
        }
        await guest.page.getByRole('button', { name: 'Close table chat' }).first().click()
        // Close our own chat panel too: an open panel intentionally covers the table.
        await host.page.getByRole('button', { name: 'Close table chat' }).first().click()

        // Targeted quick emote.
        let panel = await openTargetPanel(host, guest.name)
        await expect(panel.getByLabel(`${guest.name} stats`)).toBeVisible()
        // Desktop: the middle finger is a prank button ("Flip off"); phones keep it as a quick emote.
        await panel.getByRole('button', { name: new RegExp(`^(Send middle finger to|Flip off) ${guest.name}$`) }).first().click()
        await expect(panel).toBeHidden()
        await expect.poll(() => {
          const entry = (guest.tap.social?.active ?? []).find((item: { playerId: string }) => item.playerId === hostId)
          return entry ? `${entry.emote}|${entry.targetPlayerId}` : ''
        }).toBe(`\u{1F595}|${guestId}`)

        // Full emoji picker with search.
        panel = await openTargetPanel(host, guest.name)
        await panel.getByRole('button', { name: 'More emojis' }).click()
        const search = panel.getByPlaceholder('Search emojis', { exact: true })
        await expect(search).toBeVisible()
        await search.fill('fire')
        const fire = panel.locator('button[data-unified="1f525"]').first()
        await expect(fire).toBeVisible()
        await fire.click()
        await expect.poll(() => (guest.tap.social?.active ?? []).find((item: { playerId: string }) => item.playerId === hostId)?.emote).toBe('\u{1F525}')
        // The picked emoji becomes a quick emote next time.
        panel = await openTargetPanel(host, guest.name)
        await expect(panel.getByRole('button', { name: `Send emoji to ${guest.name}` }).first()).toBeVisible()

        // Targeted message.
        const whisper = `nice hand ${Date.now() % 1000}`
        await panel.getByLabel(`Message ${guest.name}`).fill(whisper)
        await panel.getByRole('button', { name: 'Send', exact: true }).click()
        await expect.poll(() => (guest.tap.social?.chatLog ?? []).find((entry: { message: string }) => entry.message === whisper)?.targetPlayerId).toBe(guestId)

        // Escape closes the targeted panel.
        panel = await openTargetPanel(host, guest.name)
        await host.page.keyboard.press('Escape')
        await expect(panel).toBeHidden()

        // Chat flows the other way too.
        await visible(guest.page.getByRole('button', { name: 'Open table chat and reactions' })).first().click()
        await guest.page.getByLabel('Table message').fill('ty')
        await guest.page.getByRole('button', { name: 'Send', exact: true }).click()
        await expect.poll(() => (host.tap.social?.chatLog ?? []).some((entry: { message: string; playerId: string }) => entry.message === 'ty' && entry.playerId === guestId)).toBe(true)
        expect([...host.tap.failures, ...guest.tap.failures]).toEqual([])
      } catch (error) {
        await snap(host.page, `social-${viewport}-host-failure`)
        await snap(guest.page, `social-${viewport}-guest-failure`)
        throw error
      } finally {
        await closeAll(players)
      }
    })
  })
}
