import React, { act } from 'react'
import { create, type ReactTestInstance } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JoinForm } from '@/components/landing/JoinForm'
import { LeaveGameDialog } from '@/components/table/LeaveGameDialog'

/** Landing "Join game" / "Start new game" (with its one-step confirm), and the leave dialog. */

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const text = (node: ReactTestInstance): string =>
  node.children.map(child => (typeof child === 'string' ? child : text(child))).join('')
const button = (root: ReactTestInstance, label: string) => {
  const found = root.findAllByType('button').find(node => text(node) === label)
  if (!found) throw new Error(`No button "${label}" in: ${text(root)}`)
  return found
}
const hasButton = (root: ReactTestInstance, label: string) =>
  root.findAllByType('button').some(node => text(node) === label)

function stubBrowser() {
  const store = new Map<string, string>()
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  }
  vi.stubGlobal('sessionStorage', storage)
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', {
    localStorage: storage,
    sessionStorage: storage,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (callback: () => void) => { callback(); return 1 },
  })
}

function renderForm(startNew?: { needsConfirm: boolean; onStartNew: (profile: unknown) => void }, onJoin = vi.fn()) {
  let view!: ReturnType<typeof create>
  act(() => {
    view = create(<JoinForm submitLabel="Join game" onJoin={onJoin} startNew={startNew as never} />)
  })
  const input = view.root.findByType('input')
  act(() => {
    input.props.onChange({ target: { value: 'Sam' } })
  })
  return view
}

describe('landing: Join game or Start new game', () => {
  beforeEach(stubBrowser)
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('with people connected, Start new game asks once, then starts', () => {
    const onStartNew = vi.fn()
    const onJoin = vi.fn()
    const view = renderForm({ needsConfirm: true, onStartNew }, onJoin)
    expect(hasButton(view.root, 'Join game')).toBe(true)

    act(() => { button(view.root, 'Start new game').props.onClick() })
    expect(onStartNew).not.toHaveBeenCalled()
    expect(text(view.root)).toContain('Start a new game? This resets chips and seats for everyone.')

    act(() => { button(view.root, 'Cancel').props.onClick() })
    expect(onStartNew).not.toHaveBeenCalled()
    expect(text(view.root)).not.toContain('Start a new game?')

    act(() => { button(view.root, 'Start new game').props.onClick() })
    act(() => { button(view.root, 'Yes, start a new game').props.onClick() })
    expect(onStartNew).toHaveBeenCalledOnce()
    expect(onStartNew.mock.calls[0]![0]).toMatchObject({ nickname: 'Sam' })
    expect(onJoin).not.toHaveBeenCalled()
  })

  it('with nobody connected, Start new game goes straight in', () => {
    const onStartNew = vi.fn()
    const view = renderForm({ needsConfirm: false, onStartNew })
    act(() => { button(view.root, 'Start new game').props.onClick() })
    expect(onStartNew).toHaveBeenCalledOnce()
  })

  it('with no game to join, only the one button shows', () => {
    const view = renderForm(undefined)
    expect(hasButton(view.root, 'Start new game')).toBe(false)
  })
})

describe('leave dialog', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('offers Leave and Leave and start a new game', () => {
    const onLeave = vi.fn()
    const onLeaveAndReset = vi.fn()
    let view!: ReturnType<typeof create>
    act(() => {
      view = create(
        <LeaveGameDialog open lastPerson={false} onLeave={onLeave} onLeaveAndReset={onLeaveAndReset} onCancel={vi.fn()} />,
        { createNodeMock: () => ({ focus: () => {} }) }
      )
    })
    act(() => { button(view.root, 'Leave and start a new game').props.onClick() })
    expect(onLeaveAndReset).toHaveBeenCalledOnce()
    act(() => { button(view.root, 'Leave').props.onClick() })
    expect(onLeave).toHaveBeenCalledOnce()
  })

  it('tells the last person that the table starts fresh when they go', () => {
    let view!: ReturnType<typeof create>
    act(() => {
      view = create(
        <LeaveGameDialog open lastPerson onLeave={vi.fn()} onLeaveAndReset={vi.fn()} onCancel={vi.fn()} />,
        { createNodeMock: () => ({ focus: () => {} }) }
      )
    })
    expect(text(view.root)).toContain('the table starts a new game when you go')
    expect(hasButton(view.root, 'Leave and start a new game')).toBe(false)
  })
})
