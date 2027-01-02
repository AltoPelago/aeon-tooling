import { annotationEnd } from './structure.js'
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

export function valueTypes(source, tokens, colons) {
  const sites = new Map(), custom = new Map(), assignments = new Map(), values = new Map()
  for (const [i, token] of tokens.entries()) {
    if (token.type !== 'Colon' && token.type !== 'Equals') continue
    const colon = token.type === 'Colon'
    const offset = colon ? token.span.start.offset : tokens[i - 1]?.span.end.offset
    if (offset == null) continue
    let equals = i, start, end = offset, name, interrupted = false
    if (colon) {
      if (colons.get(offset) !== 'type') continue
      const last = annotationEnd(tokens, i)
      if (last !== undefined) {
        start = tokens[i + 1].span.start.offset
        end = tokens[last].span.end.offset
        // Preserve trivia before the type. Don't replace across comments
        // embedded in a generic argument or clarifier.
        const parts = tokens.slice(i + 1, last + 1)
        name = parts.map(t => source.slice(t.span.start.offset, t.span.end.offset)).join('')
        interrupted = name.length !== end - start
        if (tokens[last + 1]?.type !== 'Equals') {
          assignments.set(end, { name, offset })
          continue
        }
        values.set(tokens[last + 1].span.start.offset, { name, offset })
        equals = last + 1
      } else if (tokens[i + 1]?.type === 'Equals') {
        equals = i + 1
        end = token.span.end.offset
      } else continue
    } else if (values.has(token.span.start.offset) || tokens[i - 1]?.type === 'Colon') continue
    const value = kind(tokens, equals + 1)
    const labels = value === 'LeftBracket' ? listOptions(tokens, equals + 2) : undefined
    if (byKind.has(value) || name) sites.set(offset, { value, start, end, labels, interrupted })
    if (!name || types.has(tokens[i + 1].value) || name === 'node') continue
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
  return { sites, custom, assignments, values, colons }
}

export function inferredType(index, name, offset) {
  if (types.has(name)) return name
  // Generic arguments and qualifiers do not change the container delimiters.
  const container = /^(list|tuple|triple)(?:<.+>|\[.+\]|<.+>\[[^\]]+\])$/.exec(name)
  if (container) return container[1]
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
  if (site?.interrupted) return { labels: [] }
  const known = site?.labels ?? byKind.get(site?.value)
  const labels = [...(known ?? types.keys())]
  for (const [name, { first, uses }] of index?.custom ?? []) {
    if (known) {
      const use = uses.get(site.value)
      if (use && (use.first !== offset || use.repeated)) labels.push(name)
    } else if (first < offset) labels.push(name)
  }
  return { labels, start: site?.start, end: site?.end }
}

// Only recommend a datatype backed by a known literal, never the fallback
// completion menu for an incomplete or unrecognised expression.
export function literalType(site) {
  return site?.labels?.[0] ?? byKind.get(site?.value)?.[0]
}
