import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Tablets on their side and small laptop windows: the hero's lane hangs from the bottom rim only.
 * With a top as well it was stretched over the whole table, and its cards landed on the board.
 */
describe('the hero lane on a landscape 2D table', () => {
  it('is not stretched from the top bar to the bottom rim', () => {
    const css = readFileSync(join(__dirname, '../app/styles/table-pokernow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const lane = css.match(/\.room-shell\[data-skin='pn'\] \.mobile-hero-lane \{([^}]*)\}/)![1]!
    expect(lane).toMatch(/bottom: 0;/)
    expect(lane).toMatch(/top: auto;/)
  })
})
