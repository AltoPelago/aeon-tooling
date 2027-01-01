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

// The local compiler withholds events on errors. Supply missing path steps
// only to the completion parser. Keep every original offset (including UTF-16
// offsets after prose), and never consume a key from the next line as a target.
function recoverReferences(tokens) {
  const input = []
  for (const [i, token] of tokens.entries()) {
    input.push(token)
    if (!['Tilde', 'TildeArrow', 'Dot'].includes(token.type)) continue
    const end = token.span.end
    const next = tokens[i + 1]
    if (next.span.start.line > end.line || ['EOF', 'Comma', 'RightBrace', 'RightBracket', 'RightParen'].includes(next.type)) {
      input.push({ type: 'Identifier', value: 'pending', span: { start: end, end } })
    }
  }
  const { document } = parse(input, grammar)
  if (!document) return []
  return resolvePaths(document, { indexedPaths: true }).bindings
    .filter(({ sourcePlane, path }) => sourcePlane === 'body' && !path.segments.some(s => s.type === 'index'))
    .map(({ binding, path, span }) => ({
      path: formatPath(path).slice(2), to: span.end.offset,
      type: binding.datatype?.name || binding.value.type.replace(/Literal$|Node$/, '').toLowerCase()
    }))
}

export function analyze(source) {
  const { events, errors, warnings } = compile(source, { ...grammar, recovery: true, emitAnnotations: false })
  const symbols = events.filter(event => (local || event.sourcePlane === 'body') && !event.path.segments.some(segment => segment.type === 'index')).map(event => ({
    path: event.normalizedPath.slice(2),
    header: event.sourcePlane === 'header',
    name: event.sourcePlane === 'header' ? ':' + event.key : event.key,
    depth: event.path.segments.length - (event.sourcePlane === 'header' ? 3 : 2),
    type: event.datatype || event.value.type.replace(/Literal$|Node$/, '').toLowerCase(),
    from: event.span.start.offset,
    to: event.span.end.offset
  }))
  const { tokens } = tokenize(source, grammar)
  const referenceStarts = new Set()
  for (const token of tokens) {
    if (token.type === 'Tilde' || token.type === 'TildeArrow') referenceStarts.add(token.span.start.offset)
  }
  const recover = referenceStarts.size && errors.length && !errors.some(e => e.code.endsWith('_EXCEEDED'))
  const references = recover ? recoverReferences(tokens) : symbols
  return {
    symbols, references, referenceStarts, folds: foldRanges(source, tokens), marks: marks(source),
    diagnostics: [
      ...errors.map(error => diagnostic(error, 'error', source.length)),
      ...warnings.map(warning => diagnostic(warning, 'warning', source.length))
    ]
  }
}
