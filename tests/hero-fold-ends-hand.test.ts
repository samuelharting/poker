import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createHeroRig, stubLoaders, type HeroRig } from './support/heroHandsRig'

/**
 * Heads-up every fold ends the hand on the spot: the row of flat cards is no longer concealed on
 * the very snapshot that carries the fold. The cards must still go to the muck face down, not turn
 * over in front of the hero first.
 */
describe('a fold that ends the hand', () => {
  let rig: HeroRig
  beforeAll(async () => {
    stubLoaders()
    rig = await createHeroRig()
  }, 120_000)

  it('never turns the hero’s cards face up on their way to the muck', () => {
    const classes = new Set(['own-card-row', 'is-concealed'])
    const row = {
      isConnected: true,
      classList: { contains: (name: string) => classes.has(name) },
      parentElement: { dataset: {} },
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 900, top: 900, right: 1020, bottom: 1000, width: 120, height: 100 }),
    }
    const host = {
      dataset: {} as Record<string, string>,
      ownerDocument: {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }),
      closest: (): unknown => host,
      querySelector: (selector: string) => selector === '.own-card-row' ? row : null,
      querySelectorAll: () => [],
    }
    rig.frame.host = host as unknown as HTMLElement
    rig.frame.cards = [{ rank: 'Q', suit: 'clubs' }, { rank: 'Q', suit: 'hearts' }]
    for (let index = 0; index < 30; index += 1) rig.step(1 / 60, null)
    expect(rig.hands.cards[0]!.group.visible).toBe(true)

    // The fold and the end of the hand come in one snapshot.
    classes.delete('is-concealed')
    Object.assign(rig.seat, { actionKey: 'me:fold:1', actionCue: 'fold', playback: { key: 'me:fold:1', cue: 'fold', startedAtMs: rig.time * 1000 } })
    let faces = 0
    for (let index = 0; index < 120; index += 1) {
      rig.step(1 / 60, null)
      if (rig.hands.cards.some(card => card.face)) faces += 1
    }
    expect(faces).toBe(0)
    vi.unstubAllGlobals()
  })
})
