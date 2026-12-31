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
  // Candidate compilation deliberately emits no events on errors. Only use
  // a valid prefix for completion, never to certify or outline invalid input.
  let references = symbols
  const tail = local && errors.length ? source.trimEnd() : ''
  if (/~>?[\w.-]*$/.test(tail)) {
    const prefix = tail.slice(0, Math.max(0, tail.lastIndexOf('\n')))
    references = compile(prefix, grammar).events.filter(e => e.sourcePlane === 'body')
      .map(e => ({ path: e.normalizedPath.slice(2), type: e.datatype }))
  }
  return {
    symbols, references, folds: foldRanges(source), marks: marks(source),
    diagnostics: [
      ...errors.map(error => diagnostic(error, 'error', source.length)),
      ...warnings.map(warning => diagnostic(warning, 'warning', source.length))
    ]
  }
}
