import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import postcss from 'postcss'
import { describe, expect, it } from 'vitest'
import { LANDING_CARDS_PATH, buildLandingCardsCss } from '../scripts/build-landing-cards.mjs'

const root = process.cwd()
const read = (...parts: string[]) => readFileSync(join(root, ...parts), 'utf8').replace(/\r\n/g, '\n')

describe('landing page stylesheets', () => {
  it('keeps the table stylesheets out of the root layout', () => {
    // The root layout's CSS is render-blocking on the landing page. Only the
    // base layers belong there; the table's own files load with the room.
    const imports = [...read('app', 'layout.tsx').matchAll(/^import '(\.[^']+\.css)'/gm)].map(match => match[1])
    expect(imports).toEqual(['./styles/tokens.css', './globals.css', './styles/base.css', './poker-polish.css'])
  })

  it('loads the table stylesheets from the room and dev layouts', () => {
    expect(read('app', 'room', '[code]', 'layout.tsx')).toContain("import '../../table-styles'")
    expect(read('app', 'dev', 'layout.tsx')).toContain("import '../table-styles'")
    const tableStyles = read('app', 'table-styles.ts')
    // Phone calm quiets everything before it, so it stays last.
    const imports = [...tableStyles.matchAll(/^import '(\.[^']+\.css)'/gm)].map(match => match[1])
    expect(imports.length).toBeGreaterThan(20)
    expect(imports.at(-1)).toBe('./styles/phone-calm.css')
    expect(imports).toContain('./styles/cards.css')
    expect(imports).toContain('./styles/cards-real.css')
  })

  it('has an up-to-date scoped copy of the card styles for the landing hero', () => {
    // Stale? Run: node scripts/build-landing-cards.mjs
    expect(read(...LANDING_CARDS_PATH.split('/'))).toBe(buildLandingCardsCss())
  })

  it('scopes every landing card rule to the hero, so it cannot touch the table', () => {
    const css = read(...LANDING_CARDS_PATH.split('/'))
    const selectors: string[] = []
    postcss.parse(css).walkRules(rule => { selectors.push(...rule.selectors) })
    expect(selectors.length).toBeGreaterThan(40)
    for (const selector of selectors) expect(selector, selector).toContain('.lp-scene')
  })
})

describe('3D room chunk', () => {
  it('has exactly one import() site, shared by the table and the early preload', () => {
    // Two import() sites can become two chunks holding the same megabyte of
    // three.js, downloaded twice (seen in dev while wiring the preload).
    const dirs = ['app', 'components', 'hooks', 'lib']
    const walk = (dir: string): string[] => readdirSync(join(root, dir)).flatMap(name => {
      const path = `${dir}/${name}`
      if (statSync(join(root, path)).isDirectory()) return walk(path)
      return /\.(ts|tsx)$/.test(name) ? [path] : []
    })
    const sites = dirs.flatMap(walk).filter(file => (
      /(?<!typeof )import\(\s*'[^']*DesktopPokerRoom3D'\s*\)/.test(readFileSync(join(root, file), 'utf8'))
    ))
    expect(sites).toEqual(['lib/preloadRoom3D.ts'])
  })

  it('never preloads the 3D room on a phone, a touch tablet or the 2D table', () => {
    const source = read('lib', 'preloadRoom3D.ts')
    expect(source).toContain('window.matchMedia(TWO_D_LAYOUT_QUERY).matches) return false')
    expect(source).toContain("getItem('poker_scene_mode') === 'chill') return false")
    // The landing page stays free of the 3D chunk entirely.
    expect(read('app', 'page.tsx')).not.toContain('preloadRoom3D')
  })
})
