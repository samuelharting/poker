// Removes declarations of the table's stylesheets that can never win: the same
// property is set again later, for the same selector, under the same (or no)
// condition. The table grew as layers of "round" files that restate each
// other, so this is most of the weight. The result renders the same.
//
// Usage: node scripts/css-dedupe.mjs [--write]
//
// Works on the sheets of app/table-styles.ts, in that order. The base sheets
// (app/layout.tsx) load without them on the landing page and are left alone.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import postcss from 'postcss'

const write = process.argv.includes('--write')
const list = await readFile('app/table-styles.ts', 'utf8')
const files = [...list.matchAll(/^import '\.\/(styles\/[\w-]+\.css)'/gm)].map(match => path.join('app', match[1]))

// A later shorthand also resets these.
const LONGHANDS = {
  background: /^background-/,
  margin: /^margin-/,
  padding: /^padding-/,
  border: /^border-(?!radius|collapse|spacing|.*-radius)/,
  'border-radius': /^border-.*-radius$/,
  font: /^font-(?!feature|palette|synthesis)|^line-height$/,
  inset: /^(top|right|bottom|left|inset-.*)$/,
  overflow: /^overflow-[xy]$/,
  gap: /^(row|column)-gap$/,
  flex: /^flex-(grow|shrink|basis)$/,
  outline: /^outline-(?!offset)/,
  transition: /^transition-/,
  animation: /^animation-/,
}
// Newer values an old browser drops: the earlier declaration may be its fallback.
const NEWER_VALUE = /\d(dvh|svh|lvh|dvw|svw|cq\w+)\b|color-mix|light-dark|-webkit-|image-set|fit-content|\bsubgrid\b/g
const newerFeatures = value => new Set(value.match(NEWER_VALUE)?.map(match => match.replace(/^\d/, '')) ?? [])

const sheets = []
for (const file of files) sheets.push({ file, css: await readFile(file, 'utf8') })
for (const sheet of sheets) sheet.root = postcss.parse(sheet.css, { from: sheet.file })

const clean = text => text.replace(/\s+/g, ' ').trim()
function contextOf(node) {
  const chain = []
  for (let parent = node.parent; parent && parent.type !== 'root'; parent = parent.parent) {
    if (parent.type === 'atrule') chain.unshift(`@${parent.name} ${clean(parent.params)}`)
    else return null // nested rules: leave alone
  }
  return chain
}

// Every declaration, in cascade order.
const entries = []
for (const { root } of sheets) {
  root.walkRules(rule => {
    if (rule.parent?.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return
    const context = contextOf(rule)
    if (!context) return
    const selectors = rule.selectors.map(clean)
    rule.each(node => {
      if (node.type === 'decl') entries.push({ decl: node, selectors, context })
    })
  })
}

// Walk backwards: `later` holds, per selector, what is set after this point.
const later = new Map()
let removed = 0
const isPrefix = (outer, inner) => outer.length <= inner.length && outer.every((part, index) => part === inner[index])
for (const { decl, selectors, context } of entries.reverse()) {
  const features = newerFeatures(decl.value)
  const covered = selectors.every(selector => (later.get(selector) ?? []).some(entry => (
    (entry.prop === decl.prop || LONGHANDS[entry.prop]?.test(decl.prop)) &&
    (entry.important || !decl.important) &&
    isPrefix(entry.context, context) &&
    [...entry.features].every(feature => features.has(feature))
  )))
  if (covered) {
    decl.remove()
    removed += 1
    continue
  }
  for (const selector of selectors) {
    if (!later.has(selector)) later.set(selector, [])
    later.get(selector).push({ prop: decl.prop, important: Boolean(decl.important), context, features })
  }
}

// Keyframes defined again under the same name: only the last one runs.
const lastKeyframes = new Map()
for (const { root } of sheets) {
  root.each(node => {
    if (node.type !== 'atrule' || !/keyframes$/i.test(node.name)) return
    const key = `${node.name} ${node.params}`
    if (lastKeyframes.has(key)) {
      lastKeyframes.get(key).remove()
      removed += 1
    }
    lastKeyframes.set(key, node)
  })
}

for (const { file, css, root } of sheets) {
  let again = true
  while (again) {
    again = false
    root.walk(node => {
      if ((node.type === 'rule' || node.type === 'atrule') && node.nodes && !node.nodes.some(child => child.type !== 'comment')) {
        node.remove()
        again = true
      }
    })
  }
  const output = root.toString().replace(/\n{3,}/g, '\n\n')
  if (output !== css) console.log(`${file}: ${css.split('\n').length} -> ${output.split('\n').length} lines`)
  if (write) await writeFile(file, output)
}
console.log(`${removed} overridden declarations and keyframes${write ? ' removed' : ' (dry run)'}`)
