import { tokenize } from '@altopelago/aeon-lexer'
import { parse } from '@altopelago/aeon-parser'
import { grammar } from './grammar.js'
import { types } from './datatypes.js'

// A missing datatype can suppress compiler events for the entire document.
// Read the same lexer tokens as assignment completion, including across trivia.
function kind(tokens, i) {
  const token = tokens[i], next = tokens[i + 1]
  switch (token?.type) {
    case 'True': case 'False': return 'Boolean'
    case 'Yes': case 'No': case 'On': case 'Off': return 'Toggle'
    case 'Identifier':
      if (token.value === 'Infinity' || token.value === 'NaN') return token.value
      break
    case 'Symbol':
      if (token.value === '!' && ['String', 'Identifier'].includes(next?.type)) return 'Null'
      if (token.value === '-' && next?.value === 'Infinity') return 'Infinity'
      break
    case 'RightAngle':
      if (next?.type === 'String' && token.span.end.offset === next.span.start.offset) return 'Prose'
      break
    case 'DateTime': return token.value.includes('&') ? 'WTC' : 'DateTime'
    default: return token?.type
  }
}

// Derive compatible aliases from the active grammar's datatype examples.
const byKind = new Map()
for (const [name, [, example]] of types) {
  const key = kind(tokenize(example, grammar).tokens, 0)
  if (!byKind.has(key)) byKind.set(key, [])
  byKind.get(key).push(name)
}

// Look only at flat scalar lists. Stop at the first nested value so
// overlapping list sites never rescan the same subtree.
function listOptions(tokens, i) {
  let item
  for (; i < tokens.length; i++) {
    const { type } = tokens[i]
    if (type === 'RightBracket') return item ? ['list', 'list<' + item + '>'] : byKind.get('LeftBracket')
    if (type === 'Comma') continue
    if (!['Number', 'String'].includes(type) || (item && item !== type.toLowerCase())) return ['list']
    item = type.toLowerCase()
  }
}

export function valueTypes(tokens) {
  const sites = new Map(), custom = new Map()
  for (const [i, token] of tokens.entries()) {
    if (token.type !== 'Equals') continue
    const value = kind(tokens, i + 1)
    let key = i - 1
    if (tokens[key]?.type === 'RightAngle' && tokens[key - 2]?.type === 'LeftAngle') key -= 3
    const annotation = tokens[key - 1]?.type === 'Colon' && tokens[key]?.type === 'Identifier'
    if (annotation) key--
    const colon = tokens[key]?.type === 'Colon'
    const owner = tokens[colon ? key - 1 : key]
    // A shorthand header starts its line with a colon and has no owner.
    if (!owner || (colon && owner.span.end.line !== tokens[key].span.start.line)) continue
    const offset = colon ? tokens[key].span.start.offset : owner.span.end.offset
    const end = colon ? tokens[i - 1].span.end.offset : offset
    const labels = value === 'LeftBracket' ? listOptions(tokens, i + 2) : undefined
    if (byKind.has(value)) sites.set(offset, { value, end, labels })
    if (!annotation || tokens[key + 1] !== tokens[i - 1]) continue
    const name = tokens[key + 1].value
    if (types.has(name) || name === 'node') continue
    // Keep one entry per name and kind. The first use establishes when
    // inference starts, and a repeat counts even when editing the first use.
    if (!custom.has(name)) custom.set(name, { first: offset, uses: new Map() })
    const { uses } = custom.get(name)
    if (uses.has(value)) uses.get(value).repeated = true
    else uses.set(value, { first: offset, repeated: false })
  }
  if (custom.size && tokens.some(t => t.value === 'strict')) {
    const { document } = parse(tokens, { ...grammar, recovery: true })
    if (document?.header?.fields.get('mode')?.value === 'strict') custom.clear()
  }
  return { sites, custom }
}

export function inferredType(index, name, offset) {
  if (types.has(name)) return name
  let inferred
  for (const [value, use] of index?.custom.get(name)?.uses ?? []) {
    if (use.first >= offset) continue
    // Unknown or conflicting earlier values provide no safe template.
    if (inferred || !byKind.has(value)) return
    inferred = byKind.get(value)[0]
  }
  return inferred
}

export function matchingTypes(index, offset) {
  const site = index?.sites.get(offset)
  const labels = site ? [...(site.labels ?? byKind.get(site.value))] : [...types.keys()]
  for (const [name, { first, uses }] of index?.custom ?? []) {
    if (site) {
      const use = uses.get(site.value)
      if (use && (use.first !== offset || use.repeated)) labels.push(name)
    } else if (first < offset) labels.push(name)
  }
  return { labels, end: site?.end }
}
