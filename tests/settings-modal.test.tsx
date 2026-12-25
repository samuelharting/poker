import { readLadyLuckLook, setLadyLuckLook } from '@/lib/ladyLuckLook'
import React, { act } from 'react'
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TableState } from '@/lib/poker/types'

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}))

import { SettingsModal } from '@/components/table/SettingsModal'

type SettingsModalProps = React.ComponentProps<typeof SettingsModal>

const actEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT: boolean
}
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

function makeTableState(overrides: Partial<TableState> = {}): TableState {
  return {
    roomCode: 'ABC123',
    phase: 'between_hands',
    serverNow: 1,
    autoStartEnabled: true,
    autoStartDelay: 3_000,
    round: null,
    players: [],
    communityCards: [],
    pots: [],
    totalPot: 0,
    currentBet: 0,
    minRaise: 40,
    actingPlayerId: null,
    dealerSeatIndex: 0,
    smallBlind: 10,
    bigBlind: 20,
    startingStack: 1_000,
    actionTimerStart: null,
    actionTimerDuration: 30_000,
    rabbitHuntingEnabled: false,
    sevenTwoRuleEnabled: true,
    sevenTwoBountyPercent: 2,
    handNumber: 1,
    recentActions: [],
    lobbyPlayers: [],
    ...overrides,
  }
}

function makeProps(overrides: Partial<SettingsModalProps> = {}): SettingsModalProps {
  return {
    state: makeTableState(),
    yourId: 'hero',
    isHost: true,
    isConnected: true,
    suitColorMode: 'two',
    onClose: vi.fn(),
    onSetSuitColorMode: vi.fn(),
    onUpdateSettings: vi.fn(),
    onAddBots: vi.fn(),
    onSendLedgerMessage: vi.fn(),
    onRemovePlayer: vi.fn(),
    onAdjustPlayerStack: vi.fn(),
    onLeaveGame: vi.fn(),
    ...overrides,
  }
}

function nodeText(node: ReactTestInstance): string {
  return node.children
    .map(child => typeof child === 'string' ? child : nodeText(child))
    .join('')
}

function findButton(root: ReactTestInstance, label: string): ReactTestInstance {
  const button = root.findAllByType('button').find(node => nodeText(node).trim() === label)
  if (!button) {
    throw new Error(`Could not find button: ${label}`)
  }
  return button
}

function control(root: ReactTestInstance, type: 'input' | 'select', label: string): ReactTestInstance {
  const found = root.findAll(node => node.type === type && node.props['aria-label'] === label)[0]
  if (!found) throw new Error(`Could not find ${type}: ${label}`)
  return found
}

/** Type a number and leave the box, like a person does. */
function typeNumber(root: ReactTestInstance, label: string, value: string) {
  act(() => control(root, 'input', label).props.onChange({ target: { value } }))
  act(() => control(root, 'input', label).props.onBlur())
}

function findSwitch(root: ReactTestInstance, label: string): ReactTestInstance {
  const toggle = root.findAll(node => node.type === 'button' && node.props.role === 'switch' && node.props['aria-label'] === label)[0]
  if (!toggle) {
    throw new Error(`Could not find switch: ${label}`)
  }
  return toggle
}

let renderer: ReactTestRenderer | null = null

function renderModal(props: SettingsModalProps): ReactTestRenderer {
  act(() => {
    renderer = create(<SettingsModal {...props} />)
  })
  return renderer!
}

afterEach(() => {
  if (renderer) {
    act(() => renderer?.unmount())
    renderer = null
  }
})

describe('SettingsModal', () => {
  const player = (id: string, nickname: string, extra = {}) => ({
    id, nickname, stack: 1_000, bet: 0, totalInPot: 0, status: 'waiting', isDealer: false, isSB: false, isBB: false,
    showCards: 'none', isConnected: true, seatIndex: 0, hasActedThisRound: false, isSeated: true, isSpectator: false, ...extra,
  }) as TableState['players'][number] & TableState['lobbyPlayers'][number]
  const seated = (...people: ReturnType<typeof player>[]) => makeTableState({ players: people, lobbyPlayers: people })

  it('is one page: no tabs, no avatar, no leaderboard, no host badges, no chip price', () => {
    const view = renderModal(makeProps({ state: seated(player('hero', 'Hero')) }))
    act(() => findButton(view.root, 'More').props.onClick())
    expect(view.root.findAll(node => node.props.role === 'tab')).toHaveLength(0)
    expect(nodeText(view.root)).not.toMatch(/avatar|leaderboard|host|celebration|buy-in \(/i)
  })

  it('a guest sees only their own settings', () => {
    const view = renderModal(makeProps({ isHost: false, state: seated(player('hero', 'Hero')) }))
    expect(nodeText(view.root)).toContain('Suit colors')
    expect(nodeText(view.root)).toContain('GIFs')
    expect(nodeText(view.root)).not.toContain('Blinds')
    expect(nodeText(view.root)).not.toContain('Bots')
    expect(view.root.findAll(node => node.type === 'input' && node.props.type === 'number')).toHaveLength(0)
  })

  it('anyone can leave the game', () => {
    const onLeaveGame = vi.fn()
    const view = renderModal(makeProps({ isHost: false, onLeaveGame }))
    act(() => findButton(view.root, 'Leave game').props.onClick())
    expect(onLeaveGame).toHaveBeenCalledOnce()
  })

  it('New game asks first, for anyone who joined, and says a running hand stops', () => {
    const onResetTable = vi.fn()
    const state = seated(player('hero', 'Hero'))
    const view = renderModal(makeProps({ isHost: false, onResetTable, state }))
    act(() => findButton(view.root, 'New game').props.onClick())
    expect(nodeText(view.root)).toContain('Chips and seats start over for everyone.')
    act(() => findButton(view.root, 'Cancel').props.onClick())
    expect(onResetTable).not.toHaveBeenCalled()
    act(() => { view.update(<SettingsModal {...makeProps({ isHost: false, onResetTable, state: { ...state, phase: 'in_hand' } })} />) })
    act(() => findButton(view.root, 'New game').props.onClick())
    expect(nodeText(view.root)).toContain('nobody wins it')
    act(() => findButton(view.root, 'Start over').props.onClick())
    expect(onResetTable).toHaveBeenCalledExactlyOnceWith({ confirmMidHand: true })
  })

  it('hides New game from a socket that never joined and disables it offline', () => {
    const stranger = renderModal(makeProps({ isHost: false }))
    expect(stranger.root.findAllByType('button').some(button => nodeText(button) === 'New game')).toBe(false)
    act(() => { stranger.update(<SettingsModal {...makeProps({ isConnected: false })} />) })
    expect(findButton(stranger.root, 'New game').props.disabled).toBe(true)
  })

  it('a number saves when you leave the box: only that setting, inside its limits', () => {
    const onUpdateSettings = vi.fn()
    const view = renderModal(makeProps({ onUpdateSettings }))
    act(() => control(view.root, 'input', 'Turn time').props.onChange({ target: { value: '' } }))
    expect(control(view.root, 'input', 'Turn time').props.value).toBe('')
    expect(onUpdateSettings).not.toHaveBeenCalled()
    act(() => control(view.root, 'input', 'Turn time').props.onBlur())
    // Left empty: back to the saved value, nothing sent.
    expect(control(view.root, 'input', 'Turn time').props.value).toBe(30)
    expect(onUpdateSettings).not.toHaveBeenCalled()

    typeNumber(view.root, 'Turn time', '2')
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ actionTimerDuration: 5_000 })
    typeNumber(view.root, 'Starting stack', '100')
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ startingStack: 200 })
    typeNumber(view.root, 'Turn time', '30')
    expect(onUpdateSettings).toHaveBeenCalledTimes(2)
  })

  it('blinds move together and lift a starting stack that got too small', () => {
    const onUpdateSettings = vi.fn()
    const view = renderModal(makeProps({ onUpdateSettings }))
    typeNumber(view.root, 'Small blind', '25')
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ smallBlind: 25, bigBlind: 50 })
    typeNumber(view.root, 'Big blind', '200')
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ smallBlind: 10, bigBlind: 200, startingStack: 2_000 })
  })

  it('shows what is queued during a hand and says when it starts', () => {
    const view = renderModal(makeProps({ state: makeTableState({ phase: 'in_hand', pendingTableSettings: { smallBlind: 25, bigBlind: 50 } as TableState['pendingTableSettings'] }) }))
    expect(control(view.root, 'input', 'Small blind').props.value).toBe(25)
    expect(nodeText(view.root)).toContain('Changes start next hand.')
  })

  it('sets blind speed and rebuys, and never sends a chip price', () => {
    const onUpdateSettings = vi.fn()
    const onSendLedgerMessage = vi.fn()
    const view = renderModal(makeProps({ onUpdateSettings, onSendLedgerMessage }))
    act(() => control(view.root, 'select', 'Blinds go up').props.onChange({ target: { value: 'turbo' } }))
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ blindSchedule: 'turbo' })
    const pick = (value: string) => act(() => control(view.root, 'select', 'Rebuys').props.onChange({ target: { value } }))
    pick('off')
    expect(onSendLedgerMessage).toHaveBeenLastCalledWith({ type: 'update_table_settings', allowRebuys: false })
    pick('3')
    expect(onSendLedgerMessage).toHaveBeenLastCalledWith({ type: 'update_table_settings', allowRebuys: true, maxRebuys: 3 })
    pick('0')
    expect(onSendLedgerMessage).toHaveBeenLastCalledWith({ type: 'update_table_settings', allowRebuys: true, maxRebuys: 0 })
  })

  it('folds the rare rules under More: 7-2 and its size, rabbit, pause, drinking, settle up', () => {
    const onUpdateSettings = vi.fn()
    const onSendLedgerMessage = vi.fn()
    const props = makeProps({ onUpdateSettings, onSendLedgerMessage })
    const view = renderModal(props)
    expect(nodeText(view.root)).not.toContain('Rabbit hunting')
    expect(nodeText(view.root)).not.toContain('Drinking')
    act(() => findButton(view.root, 'More').props.onClick())
    act(() => findSwitch(view.root, 'Rabbit hunting').props.onClick())
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ rabbitHuntingEnabled: true })
    act(() => findSwitch(view.root, 'Drinking').props.onClick())
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ funModeEnabled: false })
    typeNumber(view.root, 'Pause between hands', '99')
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ autoStartDelay: 30_000 })
    const bounty = (value: string) => act(() => control(view.root, 'select', '7-2 bounty').props.onChange({ target: { value } }))
    bounty('off')
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ sevenTwoRuleEnabled: false })
    bounty('percent')
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ sevenTwoRuleEnabled: true, sevenTwoBountyMode: 'percent' })
    act(() => { view.update(<SettingsModal {...props} state={makeTableState({ sevenTwoBountyMode: 'percent' })} />) })
    typeNumber(view.root, 'Bounty percent', '4.5')
    expect(onUpdateSettings).toHaveBeenLastCalledWith({ sevenTwoBountyPercent: 4.5 })
    // Nobody has bought in yet: nothing to settle.
    expect(findButton(view.root, 'Settle up').props.disabled).toBe(true)
  })

  it('adds and removes bots', () => {
    const onAddBots = vi.fn()
    const onRemovePlayer = vi.fn()
    const view = renderModal(makeProps({ onAddBots, onRemovePlayer, state: seated(player('hero', 'Hero'), player('bot_1', 'Bot Ace', { isBot: true, seatIndex: 1 })) }))
    act(() => view.root.findByProps({ 'aria-label': 'Add a bot' }).props.onClick())
    expect(onAddBots).toHaveBeenCalledWith(1)
    act(() => view.root.findByProps({ 'aria-label': 'Remove a bot' }).props.onClick())
    expect(onRemovePlayer).toHaveBeenCalledWith('bot_1')
  })

  it('changes a player\'s chips and removes them only after a second tap', () => {
    const onAdjustPlayerStack = vi.fn()
    const onRemovePlayer = vi.fn()
    const view = renderModal(makeProps({ onAdjustPlayerStack, onRemovePlayer, state: seated(player('hero', 'Hero'), player('tom', 'Tom', { seatIndex: 1 })) }))
    expect(view.root.findAllByProps({ 'aria-label': 'Remove Hero' })).toHaveLength(0)
    act(() => view.root.findByProps({ 'aria-label': 'Change Tom\'s chips' }).props.onClick())
    act(() => control(view.root, 'input', 'Chip amount').props.onChange({ target: { value: '' } }))
    expect(findButton(view.root, 'Add').props.disabled).toBe(true)
    act(() => control(view.root, 'input', 'Chip amount').props.onChange({ target: { value: '250' } }))
    act(() => findButton(view.root, 'Add').props.onClick())
    act(() => findButton(view.root, 'Take').props.onClick())
    expect(onAdjustPlayerStack.mock.calls).toEqual([['tom', 250], ['tom', -250]])
    act(() => view.root.findByProps({ 'aria-label': 'Remove Tom' }).props.onClick())
    expect(onRemovePlayer).not.toHaveBeenCalled()
    act(() => findButton(view.root, 'Yes, remove').props.onClick())
    expect(onRemovePlayer).toHaveBeenCalledWith('tom')
  })

  it('suits, 3D or 2D, and how you look at your cards (3D only)', () => {
    const onSetSuitColorMode = vi.fn()
    const onSetSceneMode = vi.fn()
    const props = makeProps({ onSetSuitColorMode, onSetSceneMode, isHost: false })
    const view = renderModal(props)
    expect(findButton(view.root, '2 colors').props['aria-pressed']).toBe(true)
    act(() => findButton(view.root, '4 colors').props.onClick())
    expect(onSetSuitColorMode).toHaveBeenCalledExactlyOnceWith('four')
    act(() => findButton(view.root, '2D').props.onClick())
    expect(onSetSceneMode).toHaveBeenLastCalledWith('chill')
    act(() => findButton(view.root, '3D').props.onClick())
    expect(onSetSceneMode).toHaveBeenLastCalledWith('classic')
    expect(nodeText(view.root)).not.toContain('look at your cards')
    act(() => { view.update(<SettingsModal {...props} showThreePeekStyle />) })
    for (const style of ['Thumb lift', 'Sideways', 'Pick up', 'Quick glance', 'Cupped hands']) findButton(view.root, style)
  })

  it("Lady Luck's look: New or Old, at the 3D table only", () => {
    setLadyLuckLook('new')
    const props = makeProps({ isHost: false })
    const view = renderModal(props)
    expect(nodeText(view.root)).not.toContain("Lady Luck's look")
    act(() => { view.update(<SettingsModal {...props} showThreePeekStyle />) })
    // Easy to find: right under the 3D / 2D choice.
    const page = nodeText(view.root)
    expect(page.indexOf("Lady Luck's look")).toBeGreaterThan(page.indexOf('3D'))
    expect(page.indexOf("Lady Luck's look")).toBeLessThan(page.indexOf('Suit colors'))
    expect(findButton(view.root, 'New').props['aria-pressed']).toBe(true)
    act(() => findButton(view.root, 'Old').props.onClick())
    expect(readLadyLuckLook()).toBe('old')
    expect(findButton(view.root, 'Old').props['aria-pressed']).toBe(true)
    act(() => setLadyLuckLook('new'))
    expect(findButton(view.root, 'New').props['aria-pressed']).toBe(true)
  })

  it('sound: a switch, and a volume slider only while it is on', () => {
    const onSetSoundMuted = vi.fn()
    const onSetSoundVolume = vi.fn()
    const props = makeProps({ soundMuted: false, soundVolume: 0.65, onSetSoundMuted, onSetSoundVolume })
    const view = renderModal(props)
    act(() => control(view.root, 'input', 'Volume').props.onChange({ target: { value: '25' } }))
    expect(onSetSoundVolume).toHaveBeenCalledWith(0.25)
    act(() => findSwitch(view.root, 'Sound').props.onClick())
    expect(onSetSoundMuted).toHaveBeenCalledWith(true)
    act(() => { view.update(<SettingsModal {...props} soundMuted />) })
    expect(view.root.findAll(node => node.type === 'input' && node.props['aria-label'] === 'Volume')).toHaveLength(0)
  })

  it('closes from its button and the backdrop, not from a click inside', () => {
    const onClose = vi.fn()
    const view = renderModal(makeProps({ onClose }))
    const dialog = view.root.findByProps({ role: 'dialog' })
    expect(dialog.props['aria-modal']).toBe('true')
    const stopPropagation = vi.fn()
    act(() => dialog.props.onClick({ stopPropagation }))
    expect(stopPropagation).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
    act(() => {
      findButton(view.root, 'Close').props.onClick()
      view.root.findByProps({ className: 'settings-modal-overlay' }).props.onClick()
    })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
