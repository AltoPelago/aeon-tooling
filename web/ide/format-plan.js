import { tokenize } from '@altopelago/aeon-lexer'
import { compile } from '@altopelago/aeon-core'
import { grammar } from './grammar.js'
import { openers } from './structure.js'

const options = { ...grammar, includeComments: true }
const comment = type => type === 'LineComment' || type === 'BlockComment'

function spacing(left, right, gap) {
  if (right === 'EOF') return ''
  if (right === 'Comma' || right === 'RightBracket' || right === 'RightParen') return ''
  if (left === 'LeftBrace' && right === 'RightBrace') return ''
  if (left === 'Equals' || right === 'Equals' || left === 'Comma' ||
      left === 'LeftBrace' || right === 'RightBrace' || comment(left) || comment(right)) return ' '
  if (left === 'LeftBracket' || left === 'LeftParen' || left === 'LeftAngle' ||
      right === 'RightAngle' || left === 'Colon' || right === 'Colon' ||
      left === 'At' || right === 'At' || left === 'Dot' || right === 'Dot') return ''
  // Preserve adjacency where whitespace can distinguish two constructs.
  return gap ? ' ' : ''
}

function diagnostics(source) {
  const { errors, warnings } = compile(source, { ...grammar, recovery: true, emitAnnotations: false })
  return JSON.stringify([...errors, ...warnings].map(d => [d.code, d.message]))
}

function unchanged(source, tokens, output) {
  const next = tokenize(output, options)
  return !next.errors.length && next.tokens.length === tokens.length &&
    next.tokens.every(({ type, span }, i) => {
      const old = tokens[i]
      return old.type === type && source.slice(old.span.start.offset, old.span.end.offset) ===
        output.slice(span.start.offset, span.end.offset)
    }) && diagnostics(source) === diagnostics(output)
}

// Read the entire document for nesting context, even for a partial selection.
// Only replace complete horizontal gaps. Never rewrite a token or a line break.
export function planFormat(source, ranges) {
  const { tokens, errors } = tokenize(source, options)
  if (errors.length) return { ok: false, message: 'Resolve token errors before formatting.' }
  const changes = [], stack = []
  let rangeIndex = 0
  function edit(from, to, insert, lineStart = false) {
    if (source.slice(from, to) === insert) return
    if (ranges) {
      while (ranges[rangeIndex]?.to <= from) rangeIndex++
      const range = ranges[rangeIndex]
      if (!range || from < range.from || to > range.to ||
          (from === to && from === range.from && !lineStart)) return
    }
    changes.push({ from, to, insert })
  }

  let end = source.startsWith('\uFEFF') ? 1 : 0, previous
  for (const { type, span } of tokens) {
    if (stack.at(-1) === type) stack.pop()
    const start = span.start.offset
    const gap = source.slice(end, start)
    if (/^[ \t\r\n]*$/.test(gap)) {
      let from = end
      for (const newline of gap.matchAll(/\r\n?|\n/g)) {
        edit(from, end + newline.index, '')
        from = end + newline.index + newline[0].length
      }
      if (!previous || from !== end) {
        edit(from, start, type === 'EOF' ? '' : '  '.repeat(stack.length), true)
      } else {
        edit(from, start, spacing(previous, type, gap))
      }
    }
    if (openers.has(type)) {
      // Match the compiler's default value depth before expanding indentation.
      if (stack.length >= 256) return { ok: false, message: 'Nesting is too deep to format safely.' }
      stack.push(openers.get(type))
    }
    previous = type
    end = span.end.offset
  }

  if (changes.length) {
    let pos = 0
    const parts = []
    for (const { from, to, insert } of changes) {
      parts.push(source.slice(pos, from), insert)
      pos = to
    }
    if (!unchanged(source, tokens, parts.join('') + source.slice(pos))) {
      return { ok: false, message: 'Formatting would change tokens or diagnostics.' }
    }
  }
  return { ok: true, changes }
}
