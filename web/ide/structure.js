import { tokenize } from '@altopelago/aeon-lexer'
import { grammar } from './grammar.js'

export const openers = new Map([
  ['LeftBrace', 'RightBrace'],
  ['LeftBracket', 'RightBracket'],
  ['LeftParen', 'RightParen']
])

export function isNode(tokens, index) {
  const previous = tokens[index - 1]
  return tokens[index]?.type === 'LeftAngle' &&
    !(previous?.type === 'Identifier' && previous.span.end.offset === tokens[index].span.start.offset)
}

// Keep type arguments balanced, but never let a prose opener close a node.
export function walkPairs(source, tokens, onPair) {
  const stack = []
  for (const [i, token] of tokens.entries()) {
    if (token.type === 'LeftAngle' || openers.has(token.type)) {
      stack.push(i)
      continue
    }
    const top = tokens[stack.at(-1)]?.type
    if (top === 'LeftAngle' ? token.type === 'RightAngle' && source[token.span.end.offset] !== '`'
      : openers.get(top) === token.type) {
      const start = stack.pop()
      onPair?.(start, i)
    }
  }
  return stack
}

export function structureRanges(source, tokens, errors) {
  const folds = new Map(), pairs = new Map()
  function pair(left, right) {
    pairs.set(left, right)
    pairs.set(right, left)
  }
  function add(line, from, to) {
    // When several containers start on one line, offer the outermost one.
    if (from < to && (!folds.has(line) || from < folds.get(line).from))
      folds.set(line, { from, to })
  }
  walkPairs(source, tokens, (start, end) => {
    const open = tokens[start], close = tokens[end]
    pair(open.span.start.offset, close.span.start.offset)
    const line = open.span.start.line
    if (line === close.span.start.line || open.type === 'LeftParen') return
    let from = open.span.end.offset
    if (open.type === 'LeftAngle') {
      if (!isNode(tokens, start)) return
      const tag = tokens[start + 1]
      if (tag.span.end.line === line && tag !== close) from = tag.span.end.offset
    }
    add(line, from, close.span.start.offset)
  })
  for (const [i, token] of tokens.entries()) {
    const { start, end } = token.span
    if (token.type === 'String' || token.type === 'SymbolicLiteral')
      pair(start.offset, end.offset - 1)
    if (token.type === 'SansaAddressLiteral') selectorPairs(source, start.offset, end.offset, pair)
    if (token.type === 'String' && start.line !== end.line &&
        tokens[i - 1]?.type === 'RightAngle' && source.slice(start.offset - 1, start.offset + 1) === '>`')
      add(start.line, start.offset + 1, end.offset - 1)
  }
  // An auto-closed symbol has a pair before it has a valid name.
  for (const error of errors) {
    if (error.code !== 'INVALID_SYMBOLIC_LITERAL') continue
    const { start, end } = error.span
    if (source.slice(start.offset, end.offset) === '||') pair(start.offset, end.offset - 1)
  }
  return { folds, pairs }
}

// SANSA selectors and their quoted payloads share a single lexer token.
function selectorPairs(source, from, to, pair) {
  let quote, angle
  for (let i = from; i < to; i++) {
    if (quote !== undefined) {
      if (source[i] === '\\') i++
      else if (source[i] === '"') {
        pair(quote, i)
        quote = undefined
      }
    } else if (source[i] === '"') quote = i
    else if (source[i] === '<') angle = i
    else if (source[i] === '>' && angle !== undefined) {
      pair(angle, i)
      angle = undefined
    }
  }
}

export function foldRanges(source) {
  const { tokens, errors } = tokenize(source, grammar)
  return structureRanges(source, tokens, errors).folds
}

const keyTypes = new Set(['Identifier', 'String', 'True', 'False', 'Yes', 'No', 'On', 'Off'])

// Datatype names accept the same bare words as keys. Walk only the
// descriptor after this colon, stopping before another binding or value.
export function annotationEnd(tokens, colon) {
  const owner = tokens[colon - 1], first = tokens[colon + 1]
  if (!owner || (!keyTypes.has(owner.type) && owner.type !== 'RightBrace') ||
      owner.span.end.line !== tokens[colon].span.start.line ||
      !keyTypes.has(first?.type) || first.type === 'String') return
  let end = colon + 1
  for (const opener of ['LeftAngle', 'LeftBracket']) {
    if (tokens[end + 1]?.type !== opener) continue
    const stack = []
    do {
      const type = tokens[++end]?.type
      if (type === 'LeftAngle') stack.push('RightAngle')
      else if (type === 'LeftBracket') stack.push('RightBracket')
      else if (type === stack.at(-1)) stack.pop()
      else if (!keyTypes.has(type) && type !== 'Comma' && type !== 'Number') return
    } while (stack.length)
  }
  return end
}

export function afterKey(source) {
  const { tokens } = tokenize(source, grammar)
  const key = tokens.at(-2), previous = tokens.at(-3)
  if (key?.span.end.offset !== source.length || !keyTypes.has(key.type)) return false
  if (previous?.type === 'LeftAngle') return isNode(tokens, tokens.length - 3)
  if (previous?.type === 'Colon') {
    // Shorthand headers start with a colon. A datatype follows a key.
    return !source.slice(source.lastIndexOf('\n', previous.span.start.offset) + 1, previous.span.start.offset).trim()
  }
  if (['Equals', 'Tilde', 'TildeArrow', 'Dot'].includes(previous?.type)) return false
  const parent = tokens[walkPairs(source, tokens).at(-1)]
  if (parent && parent.type !== 'LeftBrace') return false
  return !previous || previous.span.end.line < key.span.start.line ||
    ['LeftBrace', 'Comma'].includes(previous.type)
}
