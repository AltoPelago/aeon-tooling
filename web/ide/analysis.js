import { tokenize } from '@altopelago/aeon-lexer'
import { parse } from '@altopelago/aeon-parser'
import { resolvePaths, formatPath } from '@altopelago/aeon-aes'
import { compile } from '@altopelago/aeon-core'
import { highlightAeon } from '@altopelago/aeon-highlight'

import { foldRanges } from './structure.js'
import { grammar, local } from './grammar.js'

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
function recoverReferences(source, tokens) {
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
    return result.events.filter(e => e.sourcePlane === 'body' && !e.path.segments.some(s => s.type === 'index'))
      .map(e => ({ path: e.normalizedPath.slice(2), to: e.span.end.offset, type: e.datatype || valueType(e.value) }))
  }

  // Header/prose Core withholds events on semantic errors. Its parser enforces
  // the structural limits itself. Use its tree for suggestions only.
  const input = from ? tokenize(repaired, grammar).tokens : tokens
  const { document, errors } = parse(input, grammar)
  if (!document || exceedsLimit(errors)) return []
  return resolvePaths(document, { indexedPaths: true }).bindings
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

// Track contiguous path tokens, including quoted members and numeric indices.
// Stop before surrounding punctuation, comments or the next binding.
function referenceRanges(tokens) {
  const ends = new Map()
  for (const [i, token] of tokens.entries()) {
    if (token.type !== 'Tilde' && token.type !== 'TildeArrow') continue
    let end = token.span.end.offset
    for (let j = i + 1; tokens[j]?.span.start.offset === end; j++) {
      const step = tokens[j]
      if (step.type === 'LeftBracket' && ['String', 'Number'].includes(tokens[j + 1]?.type)
          && tokens[j + 2]?.type === 'RightBracket') {
        j += 2
      } else if (!['Dot', 'Identifier', 'String', 'True', 'False', 'Yes', 'No', 'On', 'Off'].includes(step.type)) break
      end = tokens[j].span.end.offset
    }
    ends.set(token.span.end.offset, end)
  }
  return ends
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
  const { tokens } = tokenize(source, grammar)
  const ranges = referenceRanges(tokens)
  const recover = ranges.size && errors.length && !exceedsLimit(errors)
  const references = recover ? recoverReferences(source, tokens) ?? symbols : symbols
  return {
    symbols, references, ranges, folds: foldRanges(source, tokens), marks: marks(source),
    diagnostics: [
      ...errors.map(error => diagnostic(error, 'error', source.length)),
      ...warnings.map(warning => diagnostic(warning, 'warning', source.length))
    ]
  }
}
