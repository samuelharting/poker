import React, { act } from 'react'
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TableState } from '@/lib/poker/types'
import { DEFAULT_PLAYER_AVATAR_CUSTOMIZATION } from '@/lib/profile'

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
    avatarCustomization: DEFAULT_PLAYER_AVATAR_CUSTOMIZATION,
    onClose: vi.fn(),
    onSetSuitColorMode: vi.fn(),
    onUpdateAvatar: vi.fn(),
    onUpdateSettings: vi.fn(),
    onRemovePlayer: vi.fn(),
    onAdjustPlayerStack: vi.fn(),
    onSetPlayerSpectator: vi.fn(),
    onLeaveGame: vi.fn(),
    onFeedback: vi.fn(),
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

function findInput(root: ReactTestInstance, label: string): ReactTestInstance {
  const field = root.findAllByType('label').find(node => nodeText(node).includes(label))
  if (!field) {
    throw new Error(`Could not find field: ${label}`)
  }
  return field.findByType('input')
}

function findSwitch(root: ReactTestInstance, label: string): ReactTestInstance {
  const toggle = root.findAll(node => node.type === 'button' && node.props.role === 'switch' && node.props['aria-label'] === label)[0]
  if (!toggle) {
    throw new Error(`Could not find switch: ${label}`)
  }
  return toggle
}

function openTab(root: ReactTestInstance, tab: string) {
  const button = root.findAll(node => node.type === 'button' && node.props.role === 'tab' && node.props['data-tab'] === tab)[0]
  if (!button) {
    throw new Error(`Could not find tab: ${tab}`)
  }
  act(() => {
    button.props.onClick()
  })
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
  it('lets every connected player leave from room actions', () => {
    const onLeaveGame = vi.fn()
    const view = renderModal(makeProps({ isHost: false, onLeaveGame }))

    act(() => {
      findButton(view.root, 'Leave game').props.onClick()
    })

    expect(onLeaveGame).toHaveBeenCalledOnce()
  })

  it('shows New game to any seated player, behind a confirm step', () => {
    const onResetTable = vi.fn()
    const seatedGuest = { id: 'hero', nickname: 'Hero', stack: 1_000, bet: 0, totalInPot: 0, status: 'waiting', isDealer: false, isSB: false, isBB: false, showCards: 'none', isConnected: true, seatIndex: 0, hasActedThisRound: false } as TableState['players'][number]
    const view = renderModal(makeProps({ isHost: false, onResetTable, state: makeTableState({ players: [seatedGuest] }) }))

    act(() => {
      findButton(view.root, 'New game').props.onClick()
    })
    expect(onResetTable).not.toHaveBeenCalled()
    expect(nodeText(view.root)).toContain('Start a new game?')
    expect(nodeText(view.root)).toContain('This resets chips and seats for everyone.')
    expect(nodeText(view.root)).toContain('Hand count, bots, scores, drinks and the pill start over too.')

    act(() => {
      findButton(view.root, 'Cancel').props.onClick()
    })
    expect(onResetTable).not.toHaveBeenCalled()
    expect(nodeText(view.root)).not.toContain('Start a new game?')

    act(() => {
      findButton(view.root, 'New game').props.onClick()
    })
    act(() => {
      findButton(view.root, 'Yes, start a new game').props.onClick()
    })
    expect(onResetTable).toHaveBeenCalledWith({ confirmMidHand: false })
  })

  it('mid-hand, New game says the hand ends and sends the confirm', () => {
    const onResetTable = vi.fn()
    const seated = { id: 'hero', nickname: 'Hero', stack: 980, bet: 20, totalInPot: 20, status: 'active', isDealer: false, isSB: false, isBB: true, showCards: 'none', isConnected: true, seatIndex: 0, hasActedThisRound: false } as TableState['players'][number]
    const view = renderModal(makeProps({ isHost: false, onResetTable, state: makeTableState({ phase: 'in_hand', players: [seated] }) }))
    act(() => {
      findButton(view.root, 'New game').props.onClick()
    })
    expect(nodeText(view.root)).toContain('The hand being played stops now and nobody wins it.')
    act(() => {
      findButton(view.root, 'End this hand and start over').props.onClick()
    })
    expect(onResetTable).toHaveBeenCalledWith({ confirmMidHand: true })
  })

  it('shows New game to a watcher who joined but is not seated, and hides it from a socket that never joined', () => {
    const watcher = { id: 'hero', nickname: 'Hero', stack: 0, status: 'spectating', isConnected: true, isSeated: false } as TableState['lobbyPlayers'][number]
    const joined = renderModal(makeProps({ isHost: false, state: makeTableState({ lobbyPlayers: [watcher] }) }))
    expect(joined.root.findAllByType('button').some(button => nodeText(button) === 'New game')).toBe(true)
    expect(joined.root.findAll(node => node.props['data-tab'] === 'table')).toHaveLength(0)
    const stranger = renderModal(makeProps({ isHost: false }))
    expect(stranger.root.findAllByType('button').some(button => nodeText(button) === 'New game')).toBe(false)
  })

  it('disables New game while disconnected', () => {
    const view = renderModal(makeProps({ isHost: true, isConnected: false }))
    expect(findButton(view.root, 'New game').props.disabled).toBe(true)
  })

  it('lets numeric settings be cleared before typing replacement values', () => {
    const onUpdateSettings = vi.fn()
    const view = renderModal(makeProps({ onUpdateSettings }))
    openTab(view.root, 'rules')
    act(() => {
      findButton(view.root, '% of the buy-in').props.onClick()
    })
    const fields = [
      ['Small blind', '5'],
      ['Big blind', '10'],
      ['Starting stack', '500'],
      ['Turn timer', '15'],
      ['Pause between hands', '4'],
      ['Bounty %', '4.5'],
    ] as const

    for (const [label, replacement] of fields) {
      act(() => {
        findInput(view.root, label).props.onChange({ target: { value: '' } })
      })
      expect(findInput(view.root, label).props.value).toBe('')

      act(() => {
        findInput(view.root, label).props.onChange({ target: { value: replacement } })
      })
      expect(findInput(view.root, label).props.value).toBe(Number(replacement))
    }

    act(() => {
      findButton(view.root, 'Save table settings').props.onClick()
    })

    expect(onUpdateSettings).toHaveBeenCalledWith(expect.objectContaining({
      smallBlind: 5,
      bigBlind: 10,
      startingStack: 500,
      actionTimerDuration: 15_000,
      autoStartDelay: 4_000,
      sevenTwoBountyPercent: 4.5,
    }))
  })

  it('lets player chip amounts be cleared before typing a replacement', () => {
    const state = makeTableState({
      lobbyPlayers: [{
        id: 'hero',
        nickname: 'Codex Host',
        stack: 1_000,
        status: 'waiting',
        isConnected: true,
        isSeated: true,
        isSpectator: false,
      }],
    })
    const view = renderModal(makeProps({ state }))

    act(() => {
      findButton(view.root, 'Players (1)').props.onClick()
    })
    act(() => {
      findInput(view.root, 'Chip amount').props.onChange({ target: { value: '' } })
    })

    expect(findInput(view.root, 'Chip amount').props.value).toBe('')
    expect(findButton(view.root, 'Add chips').props.disabled).toBe(true)

    act(() => {
      findInput(view.root, 'Chip amount').props.onChange({ target: { value: '200' } })
    })

    expect(findInput(view.root, 'Chip amount').props.value).toBe(200)
    expect(findButton(view.root, 'Add chips').props.disabled).toBe(false)
  })

  it('keeps table and player management controls hidden from non-creators', () => {
    const state = makeTableState({
      lobbyPlayers: [{
        id: 'guest',
        nickname: 'Guest',
        stack: 1_000,
        status: 'waiting',
        isConnected: true,
        isSeated: true,
        isSpectator: false,
      }],
    })
    const view = renderModal(makeProps({ state, yourId: 'guest', isHost: false }))

    openTab(view.root, 'rules')
    expect(nodeText(view.root)).toContain('Only the host can change these.')
    expect(nodeText(view.root)).toContain('Blinds go up')
    expect(view.root.findAllByType('input').some(input => input.props.type === 'number')).toBe(false)
    expect(view.root.findAllByType('button').some(button => nodeText(button).trim() === 'Save table settings')).toBe(false)

    act(() => {
      findButton(view.root, 'Players (1)').props.onClick()
    })

    expect(nodeText(view.root)).toContain('Only the host can manage players')
    expect(view.root.findAllByType('button').some(button => nodeText(button).trim() === 'Add chips')).toBe(false)
    expect(view.root.findAllByType('button').some(button => nodeText(button).trim() === 'Kick player')).toBe(false)
  })

  it('keeps save from treating a temporarily empty number as zero', () => {
    const onUpdateSettings = vi.fn()
    const onFeedback = vi.fn()
    const view = renderModal(makeProps({ onUpdateSettings, onFeedback }))
    openTab(view.root, 'rules')

    act(() => {
      findInput(view.root, 'Small blind').props.onChange({ target: { value: '' } })
    })
    act(() => {
      findButton(view.root, 'Save table settings').props.onClick()
    })

    expect(onUpdateSettings).not.toHaveBeenCalled()
    expect(onFeedback).toHaveBeenCalledWith(
      'Enter a number in every numeric setting before saving.',
      'error'
    )
  })

  it('preserves unsaved numeric edits through rule toggles and resets to the server snapshot', () => {
    const onUpdateSettings = vi.fn()
    const view = renderModal(makeProps({ onUpdateSettings }))
    openTab(view.root, 'rules')

    act(() => {
      findInput(view.root, 'Small blind').props.onChange({ target: { value: '35' } })
    })
    act(() => {
      findSwitch(view.root, 'Rabbit hunting').props.onClick()
    })

    expect(findInput(view.root, 'Small blind').props.value).toBe(35)
    expect(findSwitch(view.root, 'Rabbit hunting').props['aria-checked']).toBe(true)
    expect(onUpdateSettings).not.toHaveBeenCalled()

    act(() => {
      findButton(view.root, 'Undo changes').props.onClick()
    })

    expect(findInput(view.root, 'Small blind').props.value).toBe(10)
    expect(findSwitch(view.root, 'Rabbit hunting').props['aria-checked']).toBe(false)
    expect(findButton(view.root, 'Save table settings').props.disabled).toBe(true)
    expect(onUpdateSettings).not.toHaveBeenCalled()
  })

  it('submits one atomic payload with every value normalized at save time', () => {
    const onUpdateSettings = vi.fn()
    const view = renderModal(makeProps({ onUpdateSettings }))
    openTab(view.root, 'rules')

    act(() => {
      findButton(view.root, '% of the buy-in').props.onClick()
    })
    act(() => {
      findInput(view.root, 'Bounty %').props.onChange({ target: { value: '200' } })
    })
    act(() => {
      findInput(view.root, 'Small blind').props.onChange({ target: { value: '25' } })
      findInput(view.root, 'Big blind').props.onChange({ target: { value: '15' } })
      findInput(view.root, 'Starting stack').props.onChange({ target: { value: '100' } })
      findInput(view.root, 'Turn timer').props.onChange({ target: { value: '2' } })
      findInput(view.root, 'Pause between hands').props.onChange({ target: { value: '99' } })
    })
    act(() => {
      findSwitch(view.root, 'Rabbit hunting').props.onClick()
      findSwitch(view.root, '7-2 bounty').props.onClick()
    })

    expect(onUpdateSettings).not.toHaveBeenCalled()

    act(() => {
      findButton(view.root, 'Save table settings').props.onClick()
    })

    expect(onUpdateSettings).toHaveBeenCalledTimes(1)
    expect(onUpdateSettings).toHaveBeenCalledWith({
      smallBlind: 25,
      bigBlind: 25,
      startingStack: 250,
      actionTimerDuration: 5_000,
      autoStartDelay: 30_000,
      rabbitHuntingEnabled: true,
      sevenTwoRuleEnabled: false,
      sevenTwoBountyPercent: 100,
      sevenTwoBountyMode: 'percent',
    })
  })

  it('saves live-hand changes for the next hand and shows the queued state', () => {
    const onUpdateSettings = vi.fn()
    const liveState = makeTableState({ phase: 'in_hand' })
    const props = makeProps({ state: liveState, onUpdateSettings })
    const view = renderModal(props)
    openTab(view.root, 'rules')

    act(() => {
      findInput(view.root, 'Small blind').props.onChange({ target: { value: '25' } })
    })

    expect(findButton(view.root, 'Save for next hand').props.disabled).toBe(false)
    expect(nodeText(view.root)).toContain('Save now and changes will apply automatically next hand.')

    act(() => {
      findButton(view.root, 'Save for next hand').props.onClick()
    })
    expect(onUpdateSettings).toHaveBeenCalledOnce()

    act(() => {
      view.update(<SettingsModal
        {...props}
        state={makeTableState({
          phase: 'in_hand',
          pendingTableSettings: {
            smallBlind: 25,
            bigBlind: 25,
            startingStack: 1_000,
            actionTimerDuration: 30_000,
            autoStartDelay: 3_000,
            rabbitHuntingEnabled: false,
            sevenTwoRuleEnabled: true,
            sevenTwoBountyPercent: 2,
          },
        })}
      />)
    })

    expect(findButton(view.root, 'Saved for next hand').props.disabled).toBe(true)
    expect(nodeText(view.root)).toContain('Settings saved. They’ll apply automatically next hand.')
  })

  it('keeps suit controls and both dialog close paths wired with accurate state', () => {
    const onClose = vi.fn()
    const onSetSuitColorMode = vi.fn()
    const props = makeProps({ onClose, onSetSuitColorMode })
    const view = renderModal(props)

    const dialog = view.root.findByProps({ role: 'dialog' })
    expect(dialog.props['aria-modal']).toBe('true')
    expect(dialog.props['aria-labelledby']).toBe('table-settings-dialog-title')
    expect(findButton(view.root, '2-color suits').props['aria-pressed']).toBe(true)
    expect(findButton(view.root, '4-color suits').props['aria-pressed']).toBe(false)

    act(() => {
      findButton(view.root, '4-color suits').props.onClick()
    })
    expect(onSetSuitColorMode).toHaveBeenCalledOnce()
    expect(onSetSuitColorMode).toHaveBeenCalledWith('four')

    act(() => {
      view.update(<SettingsModal {...props} suitColorMode="four" />)
    })
    expect(findButton(view.root, '2-color suits').props['aria-pressed']).toBe(false)
    expect(findButton(view.root, '4-color suits').props['aria-pressed']).toBe(true)

    const stopPropagation = vi.fn()
    act(() => {
      view.root.findByProps({ role: 'dialog' }).props.onClick({ stopPropagation })
    })
    expect(stopPropagation).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()

    act(() => {
      findButton(view.root, 'Close').props.onClick()
      view.root.findByProps({ className: 'settings-modal-overlay' }).props.onClick()
    })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('offers one Table view choice, 3D or 2D, with no theme list or Chill wording', () => {
    const onSetSceneMode = vi.fn()
    const props = makeProps({ sceneMode: 'classic', onSetSceneMode })
    const view = renderModal(props)

    const option = (value: string) => view.root.findAll(node => node.type === 'button' && node.props['data-table-view'] === value)[0]!
    expect(option('3d').props['aria-pressed']).toBe(true)
    expect(option('2d').props['aria-pressed']).toBe(false)
    expect(nodeText(view.root)).toContain('Sit at the table in the basement')
    for (const old of ['Lounge', 'Chill', 'High Roller', 'Neon Rooftop']) {
      expect(nodeText(view.root)).not.toContain(old)
    }

    act(() => {
      option('2d').props.onClick()
    })
    expect(onSetSceneMode).toHaveBeenLastCalledWith('chill')

    act(() => {
      view.update(<SettingsModal {...props} sceneMode="chill" />)
    })
    expect(option('2d').props['aria-pressed']).toBe(true)
    act(() => {
      option('3d').props.onClick()
    })
    expect(onSetSceneMode).toHaveBeenLastCalledWith('classic')
  })

  it('has no 2D card peek setting; the 3D peek choice shows only on the 3D table', () => {
    const peekOptions = (view: ReactTestRenderer) =>
      view.root.findAll(node => node.type === 'button' && node.props['data-peek-style-3d-option'] !== undefined)
    const twoD = renderModal(makeProps({ sceneMode: 'chill' }))
    expect(peekOptions(twoD)).toHaveLength(0)
    expect(nodeText(twoD.root)).not.toContain('Light wipe')
    expect(nodeText(twoD.root)).not.toContain('look at your cards')
    act(() => {
      twoD.update(<SettingsModal {...makeProps({ sceneMode: 'classic', showThreePeekStyle: true })} />)
    })
    expect(peekOptions(twoD).length).toBeGreaterThanOrEqual(3)
    expect(nodeText(twoD.root)).toContain('How you look at your cards in 3D')
  })

  it('updates local sound preferences without saving table settings', () => {
    const onUpdateSettings = vi.fn()
    const onSetSoundMuted = vi.fn()
    const onSetSoundVolume = vi.fn()
    const view = renderModal(makeProps({
      soundMuted: false,
      soundVolume: 0.65,
      onSetSoundMuted,
      onSetSoundVolume,
      onUpdateSettings,
    }))

    openTab(view.root, 'sound')
    expect(findSwitch(view.root, 'Table sounds').props['aria-checked']).toBe(true)
    expect(findInput(view.root, 'Volume').props.value).toBe(65)

    act(() => {
      findSwitch(view.root, 'Table sounds').props.onClick()
      findInput(view.root, 'Volume').props.onChange({ target: { value: '25' } })
    })

    expect(onSetSoundMuted).toHaveBeenCalledWith(true)
    expect(onSetSoundVolume).toHaveBeenCalledWith(0.25)
    expect(onUpdateSettings).not.toHaveBeenCalled()
  })

  it('previews a complete avatar look and only publishes it on explicit save', () => {
    const onUpdateAvatar = vi.fn()
    const avatarCustomization = {
      ...DEFAULT_PLAYER_AVATAR_CUSTOMIZATION,
      modelKey: 'casual' as const,
      jacketColor: 'midnight' as const,
    }
    const view = renderModal(makeProps({ avatarCustomization, onUpdateAvatar }))

    openTab(view.root, 'avatar')

    expect(findButton(view.root, 'Avatar saved').props.disabled).toBe(true)
    // No pick yet: the table chooses ("Surprise me").
    expect(view.root.findByProps({ role: 'img' }).props['aria-label']).toContain('Surprise me')
    // The old outfit groups are gone for the realistic players.
    expect(view.root.findAllByType('button').some(node => nodeText(node).trim() === 'Fedora')).toBe(false)

    act(() => {
      findButton(view.root, 'Platinum Drip').props.onClick()
      findButton(view.root, 'Chip Shuffle').props.onClick()
      findButton(view.root, 'Fist Pump').props.onClick()
    })

    expect(onUpdateAvatar).not.toHaveBeenCalled()
    expect(findButton(view.root, 'Platinum Drip').props['aria-pressed']).toBe(true)
    expect(view.root.findByProps({ role: 'img' }).props['aria-label']).toContain(
      'Platinum Drip \u00b7 Chip Shuffle tell \u00b7 Fist Pump win'
    )
    expect(nodeText(view.root)).toContain('Previewing unsaved changes.')

    act(() => {
      findButton(view.root, 'Save avatar').props.onClick()
    })

    expect(onUpdateAvatar).toHaveBeenCalledOnce()
    expect(onUpdateAvatar).toHaveBeenCalledWith({
      ...avatarCustomization,
      person: 'male-adult-04',
      idleTell: 'chip_shuffle',
      celebration: 'fist_pump',
    })
  })

  it('can reset an unsaved avatar draft without publishing it', () => {
    const onUpdateAvatar = vi.fn()
    const view = renderModal(makeProps({ onUpdateAvatar }))

    openTab(view.root, 'avatar')
    act(() => {
      findButton(view.root, 'Gold Drip').props.onClick()
    })
    expect(findButton(view.root, 'Save avatar').props.disabled).toBe(false)

    act(() => {
      findButton(view.root, 'Reset avatar').props.onClick()
    })

    expect(findButton(view.root, 'Avatar saved').props.disabled).toBe(true)
    expect(view.root.findByProps({ role: 'img' }).props['aria-label']).toContain('Surprise me')
    expect(onUpdateAvatar).not.toHaveBeenCalled()
  })
})
