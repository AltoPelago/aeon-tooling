import { describe } from './hover-index.js'
import { breadcrumbIndex } from './breadcrumb-index.js'
import { quickFixCandidates } from './quick-fix-plan.js'
import { navigationIndex } from './navigation-index.js'
import { valueTypes } from './value-types.js'
import { parseAddress } from '@altopelago/sansa'
import { tokenize } from '@altopelago/aeon-lexer'
import { parse } from '@altopelago/aeon-parser'
import { resolvePaths, formatPath } from '@altopelago/aeon-aes'
import { compile } from '@altopelago/aeon-core'
import { highlightAeon } from '@altopelago/aeon-highlight'

import { structureRanges } from './structure.js'
import { grammar, local, docCommentRange, groupDocComments } from './grammar.js'

// Convert the highlighter's escaped spans to source offsets without injecting HTML.
export function marks(source) {
  const ranges = [], stack = []
  let offset = 0
  for (const [part, style] of highlightAeon(source, grammar).matchAll(/<span class="([\w-]+)">|<\/span>|[^<]+/g)) {
    if (style) stack.push(style)
    else if (part === '</span>') stack.pop()
    else {
      const text = part.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
      if (!source.startsWith(text, offset)) return []
      if (stack.length && text.length) ranges.push([offset, offset + text.length, stack.at(-1)])
      offset += text.length
    }
  }
  return offset === source.length ? ranges : []
}

function diagnostic(issue, severity, length) {
  const from = Math.min(issue.span?.start.offset ?? 0, length)
  const to = Math.min(Math.max(issue.span?.end.offset ?? from, from + 1), length)
  let message = issue.message
  if (issue.found === '' && issue.expected) message = 'Expected ' + issue.expected + ' at the end of the document.'
  return { from, to, severity, message, source: issue.code }
}

// Use same-width placeholders so the original UTF-16 offsets still identify
// earlier bindings, even when several references are incomplete.
function recoverReferences(source, tokens, targets) {
  const parts = []
  let from = 0
  for (const [i, token] of tokens.entries()) {
    if (!['Tilde', 'TildeArrow', 'Dot'].includes(token.type)) continue
    const { start, end } = token.span
    const next = tokens[i + 1]
    if (next.span.start.line > end.line || ['EOF', 'Comma', 'RightBrace', 'RightBracket', 'RightParen'].includes(next.type)) {
      parts.push(source.slice(from, start.offset), token.type === 'Dot' ? ' ' : '0'.padEnd(end.offset - start.offset))
      from = end.offset
    }
  }
  const repaired = from ? parts.join('') + source.slice(from) : source
  if (!local) {
    // Published Core checks key and path limits between parsing and resolution.
    // Never pass its recovered syntax tree straight to the path resolver.
    if (!from) return null
    const result = compile(repaired, { ...grammar, recovery: true, emitAnnotations: false })
    for (const event of result.events) recordTarget(targets, event.value)
    return result.events.filter(e => e.sourcePlane === 'body' && !e.path.segments.some(s => s.type === 'index'))
      .map(e => ({ path: e.normalizedPath.slice(2), to: e.span.end.offset, type: e.datatype || valueType(e.value) }))
  }

  // Header/prose Core withholds events on semantic errors. Its parser enforces
  // the structural limits itself. Use its tree for suggestions only.
  const input = from ? tokenize(repaired, grammar).tokens : tokens
  const { document, errors } = parse(input, grammar)
  if (!document || exceedsLimit(errors)) return []
  const { bindings } = resolvePaths(document, { indexedPaths: true })
  for (const { binding } of bindings) recordTarget(targets, binding.value)
  return bindings
    .filter(({ sourcePlane, path }) => sourcePlane === 'body' && !path.segments.some(s => s.type === 'index'))
    .map(({ binding, path, span }) => ({
      path: formatPath(path).slice(2), to: span.end.offset,
      type: binding.datatype?.name || valueType(binding.value)
    }))
}

function valueType(value) {
  return value.type.replace(/Literal$|Node$/, '').toLowerCase()
}

function exceedsLimit(errors) {
  return errors.some(e => e.code.endsWith('_EXCEEDED'))
}

function recordTarget(targets, value) {
  if (value.type === 'CloneReference' || value.type === 'PointerReference')
    targets.set(value.span.start.offset, value.span.end.offset)
}

// Key ranges by the offset after the operator. The parser knows which spaced,
// quoted, indexed and attribute steps belong to the path in each grammar.
function referenceRanges(source, tokens, targets) {
  const ranges = new Map()
  for (const [i, token] of tokens.entries()) {
    if (token.type !== 'Tilde' && token.type !== 'TildeArrow') continue
    const start = token.span.end.offset
    const target = targets.get(token.span.start.offset)
    let end = start
    // A dangling operator may have taken the next line's key as its target.
    const nextBinding = tokens[i + 1].span.start.line > token.span.end.line &&
      ['Equals', 'Colon', 'At'].includes(tokens[i + 2]?.type)
    if (target && !nextBinding) {
      for (let j = i + 1; tokens[j].span.end.offset <= target; j++) {
        const step = tokens[j]
        if (step.type === 'EOF') break
        // Comments are gaps between tokens. Never remove one on acceptance.
        if (source.slice(end, step.span.start.offset).trim()) {
          end = null
          break
        }
        end = step.span.end.offset
      }
    }
    if (end === null) continue
    // Incomplete paths can be absent from the tree or lack the final dot.
    while (end < source.length && /[\w.-]/.test(source[end])) end++
    if (!target && ['[', '@', '"', "'", '$'].includes(source[end])) continue
    ranges.set(start, end)
  }
  return ranges
}

// Use the same spelling as AES paths even for explicitly quoted bare keys.
function lookupPath(address) {
  if (!address.includes('["')) return address
  const result = parseAddress(address)
  return result.ok ? result.address.canonical : address
}

// Index only the parent paths and exact addresses requested by SANSA
// literals. Repeated addresses share their member arrays across the worker.
function sansaSites(source, tokens, events, errors) {
  const sites = new Map(), parents = new Map(), matches = new Map()
  const literals = tokens.filter(t => t.type === 'SansaAddressLiteral')
  if (!literals.length || exceedsLimit(errors)) return sites
  const parts = []
  let from = 0
  for (const { value, span } of literals) {
    const root = value.length === 1
    const index = value.endsWith('[]')
    const step = value.match(/\.([\w-]*)$/)
    const site = { from: span.start.offset, root, index, prefix: step?.[1] }
    sites.set(span.end.offset, site)
    if (value[0] === '$') {
      const parent = root ? '$' : step && lookupPath(value.slice(0, step.index))
      if (parent) {
        if (!parents.has(parent)) parents.set(parent, [])
        site.members = parents.get(parent)
      }
      if (!root && !value.endsWith('.')) {
        const address = lookupPath(index ? value.slice(0, -2) : value)
        if (!matches.has(address)) matches.set(address, [])
        matches.get(address).push(site)
      }
    }
    // A trailing dot or empty index is an editing state. Recompile a
    // same-width root placeholder solely for lookup, retaining diagnostics.
    if (errors.length && (value.endsWith('.') || index)) {
      parts.push(source.slice(from, span.start.offset), value[0].padEnd(value.length))
      from = span.end.offset
    }
  }
  if (from) {
    const repaired = compile(parts.join('') + source.slice(from), { ...grammar, recovery: true, emitAnnotations: false })
    if (exceedsLimit(repaired.errors)) return sites
    events = repaired.events
  }
  for (const event of events) {
    if (event.sourcePlane !== 'body') continue
    const { path, value } = event
    const object = value.type === 'ObjectNode'
    const count = value.elements?.length
    if (matches.size && (object || count !== undefined)) {
      for (const site of matches.get(formatPath(path)) ?? []) {
        site.object = object
        site.count = count
      }
    }
    const key = path.segments.at(-1)
    if (!parents.size || key.type !== 'member') continue
    const members = parents.get(formatPath({ segments: path.segments.slice(0, -1) }))
    if (members) members.push({
      name: formatPath({ segments: [key] }).slice(1),
      type: event.datatype || valueType(value), container: object || count !== undefined,
      from: value.span.start.offset
    })
  }
  return sites
}

// Unlike a line suffix, the token stream sees assignments and values
// separated from their header key by comments or newlines.
function headerSites(tokens, colons) {
  const sites = new Map()
  for (const [i, token] of tokens.entries()) {
    if (colons.get(token.span.start.offset) !== 'header') continue
    const key = tokens[i + 1]
    if (key?.type !== 'Identifier' || key.span.start.line !== token.span.start.line) continue
    const assigned = tokens[i + 2]?.type === 'Equals'
    const value = assigned && tokens[i + 3]
    sites.set(token.span.start.offset, {
      end: key.span.end.offset, assigned,
      value: ['SymbolicLiteral', 'SeparatorLiteral'].includes(value?.type) ? value.span : undefined
    })
  }
  return sites
}

export function analyze(source) {
  const { events, errors, warnings } = compile(source, { ...grammar, recovery: true, emitAnnotations: false })
  const symbols = events.filter(event => (local || event.sourcePlane === 'body') && !event.path.segments.some(segment => segment.type === 'index')).map(event => ({
    path: event.normalizedPath.slice(2),
    header: event.sourcePlane === 'header',
    name: event.sourcePlane === 'header' ? ':' + event.key : event.key,
    depth: event.path.segments.length - (event.sourcePlane === 'header' ? 3 : 2),
    type: event.datatype || valueType(event.value),
    from: event.span.start.offset,
    to: event.span.end.offset
  }))
  const { tokens: all, errors: lexerErrors } = tokenize(source, { ...grammar, includeComments: true })
  const commentStarts = new Map(), docComments = []
  const tokens = []
  for (const token of all) {
    const line = token.type === 'LineComment'
    const site = docCommentRange(token)
    if (site) docComments.push(site)
    if (!line && token.type !== 'BlockComment') tokens.push(token)
    const slash = token.type === 'Symbol' && token.value === '/'
    if (!slash && !(line && token.value.startsWith('//'))) continue
    // Ask the active lexer about the host directive slot, including shebangs.
    const start = token.span.start
    const host = start.line <= 2 && start.column <= 2 &&
      tokenize(source.slice(0, start.offset) + '//!', { ...grammar, includeComments: true })
        .tokens.at(-2)?.comment?.channel === 'host'
    const prefix = line ? '//' : '/'
    commentStarts.set(start.offset + prefix.length, { prefix, host })
  }
  groupDocComments(source, docComments)
  const targets = new Map()
  for (const event of events) recordTarget(targets, event.value)
  const recover = errors.length && !exceedsLimit(errors) &&
    tokens.some(t => t.type === 'Tilde' || t.type === 'TildeArrow')
  const references = recover ? recoverReferences(source, tokens, targets) ?? symbols : symbols
  const ranges = referenceRanges(source, tokens, targets)
  const { colons, ...structure } = structureRanges(source, tokens, lexerErrors)
  const types = valueTypes(source, tokens, colons)
  const crumbs = breadcrumbIndex(source, tokens, colons, structure.pairs)
  const navigation = navigationIndex(events, tokens, errors, crumbs)
  // Some grammar versions suppress events on semantic errors. Use only
  // original parser spans here, never the repaired text used by completions.
  if (!events.length && errors.length && !exceedsLimit(errors)) {
    const { document, errors: issues } = parse(tokens, grammar)
    if (document && !exceedsLimit(issues)) {
      const starts = new Map(tokens.map((t, i) => [t.span.start.offset, i]))
      for (const { binding, path, sourcePlane, span } of resolvePaths(document, { indexedPaths: true }).bindings) {
        const key = sourcePlane === 'header' ? ':' + binding.key : formatPath(path)
        crumbs.add(key, binding, binding.value, starts.get(span.start.offset),
          binding.datatype?.name ?? describe(binding.value).type)
      }
    }
  }
  return {
    fixCandidates: quickFixCandidates(source, errors, tokens, types, structure.pairs),
    ...navigation, breadcrumbs: crumbs.finish(),
    symbols, references, ranges, commentStarts, docComments, valueTypes: types,
    sansa: sansaSites(source, tokens, events, errors), headers: local ? headerSites(tokens, colons) : undefined,
    ...structure, marks: marks(source),
    diagnostics: [
      ...errors.map(error => diagnostic(error, 'error', source.length)),
      ...warnings.map(warning => diagnostic(warning, 'warning', source.length))
    ]
  }
}
