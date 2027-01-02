import { tokenize } from '@altopelago/aeon-lexer'
import { grammar, local } from './grammar.js'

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
export function walkPairs(source, tokens, onPair, visit) {
  const stack = []
  for (const [i, token] of tokens.entries()) {
    visit?.(i, stack.at(-1))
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
  const folds = new Map(), pairs = new Map(), nodeTags = new Map(), colons = new Map()
  const nodeNames = new Map(), tagCounts = new Map()
  const bindingHeads = new Map()
  const blocks = new Map(), attributeSites = []
  const attributeCounts = new Map()
  // Only visit direct members of a node's own @{...}. The delimiter stack
  // keeps nested objects, selectors and metadata on other keys separate.
  function attributeEntry(block, i, parent, boundary) {
    const token = tokens[i], previous = tokens[i - 1]
    if (token.type === 'Equals' && block.key) {
      const { value, span } = block.key
      const label = source.slice(span.start.offset, span.end.offset)
      const entry = block.counts.get(value)
      if (entry) entry.count++
      else block.counts.set(value, { label, count: 1 })
      block.used.add(value)
      block.key = null
      return
    }
    if (parent !== i - 1 && !boundary) return
    const key = keyTypes.has(token.type)
    block.key = key ? token : null
    if (token.type === 'LeftAngle' && keyTypes.has(tokens[i + 1]?.type))
      block.used.add(tokens[i + 1].value)
    if (!key && !['RightBrace', 'EOF', 'Comma', 'RightAngle'].includes(token.type)) return
    const start = token.span.start.offset
    const gap = source.slice(previous.span.end.offset, start)
    const trivia = gap.trimEnd()
    if (trivia && !trivia.endsWith('*/') && !gap.slice(trivia.length).includes('\n')) return
    const from = previous.span.end.offset + trivia.length
    const end = key ? token.span.end.offset : start
    attributeSites.push({ from, start, end, block })
  }
  let header = local
  function visit(i, parent) {
    const token = tokens[i], previous = tokens[i - 1]
    const newLine = !previous || previous.span.end.line < token.span.start.line
    const boundary = !previous || previous.type === 'Comma' ||
      (newLine && !['Equals', 'Colon', 'At'].includes(previous.type))
    // Only named bindings can take this sequence. A tag, a list item and
    // a value can all have the same spelling as a key.
    const containerType = tokens[parent]?.type
    if ((parent === undefined || containerType === 'LeftBrace') &&
        (boundary || parent === i - 1) && keyTypes.has(token.type) &&
        source[token.span.start.offset] !== '`') {
      bindingHeads.set(token.span.end.offset, 'key')
      const id = tokens[i + 1]
      if (id?.type === 'StructuralIdentity')
        bindingHeads.set(id.span.end.offset, 'identity')
    }
    const block = blocks.get(parent)
    if (block) attributeEntry(block, i, parent, boundary)
    if (parent === undefined && header && boundary) {
      if (token.type === 'Colon') {
        colons.set(token.span.start.offset, 'header')
        if (tokens[i + 1]?.value === 'aeon') header = false
        return
      }
      // A header assignment can continue across a line break before '='.
      if (keyTypes.has(token.type) || token.type === 'LeftAngle') header = false
    }
    // A node child is inside parentheses. An angle directly inside another
    // angle belongs to a nested datatype, even with whitespace before '<'.
    if (token.type === 'LeftAngle' && tokens[parent]?.type !== 'LeftAngle' &&
        isNode(tokens, i) && tokens[i - 2]?.type !== 'Colon') {
      const tag = tokens[i + 1]
      const from = token.span.end.offset
      if (['RightAngle', 'EOF', 'Comma', 'RightBracket', 'RightParen', 'RightBrace'].includes(tag?.type)) {
        nodeTags.set(from, { empty: true, from, close: tag.type === 'RightAngle' ? tag.span.end.offset : null })
        return
      }
      if (!keyTypes.has(tag?.type) || source[tag.span.start.offset] === '`') return
      // Keep the source spelling so quoted and escaped tags remain valid.
      const name = source.slice(tag.span.start.offset, tag.span.end.offset)
      nodeNames.set(i, name)
      const head = tokens[i + 2]?.type === 'StructuralIdentity' ? i + 2 : i + 1
      const end = tokens[head].span.end, next = tokens[head + 1]
      if (next.type === 'At' && tokens[head + 2]?.type === 'LeftBrace') {
        if (!attributeCounts.has(tag.value)) attributeCounts.set(tag.value, new Map())
        blocks.set(head + 2, { counts: attributeCounts.get(tag.value), used: new Set() })
      }
      const site = head === i + 1 ? { from: tag.span.start.offset, name } : {}
      if (next.type === 'RightAngle') nodeTags.set(end.offset, { ...site, close: next.span.end.offset })
      else if (next.type === 'LeftParen' || next.type === 'Colon')
        nodeTags.set(end.offset, { attributesOnly: true })
      else if (['EOF', 'Comma', 'RightBracket', 'RightParen', 'RightBrace'].includes(next.type) ||
          (next.span.start.line > end.line && !['At', 'StructuralIdentity'].includes(next.type)))
        nodeTags.set(end.offset, { ...site, close: null })
    }
    if (token.type !== 'Colon') return
    const named = previous && !newLine && (keyTypes.has(previous.type) ||
      previous.type === 'StructuralIdentity' || previous.type === 'RightBrace')
    const anonymous = (containerType === 'LeftBracket' || containerType === 'LeftParen') &&
      (boundary || parent === i - 1 || previous.type === 'StructuralIdentity' || previous.type === 'RightBrace')
    if (containerType === 'LeftAngle' && isNode(tokens, parent))
      colons.set(token.span.start.offset, 'node')
    else if (anonymous || named) colons.set(token.span.start.offset, 'type')
  }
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
    const name = nodeNames.get(start)
    if (name) tagCounts.set(name, (tagCounts.get(name) ?? 0) + 1)
    const open = tokens[start], close = tokens[end]
    pair(open.span.start.offset, close.span.start.offset)
    if (open.type === 'LeftBrace' && tokens[start - 1]?.type === 'At' &&
        bindingHeads.has(tokens[start - 2]?.span.end.offset))
      bindingHeads.set(close.span.end.offset, 'attributes')
    const line = open.span.start.line
    if (line === close.span.start.line || open.type === 'LeftParen') return
    let from = open.span.end.offset
    if (open.type === 'LeftAngle') {
      if (!isNode(tokens, start)) return
      const tag = tokens[start + 1]
      if (tag.span.end.line === line && tag !== close) from = tag.span.end.offset
    }
    add(line, from, close.span.start.offset)
  }, visit)
  for (const [i, token] of tokens.entries()) {
    const { start, end } = token.span
    if (token.type === 'String' || token.type === 'SymbolicLiteral' || token.type === 'StructuralIdentity')
      pair(start.offset, end.offset - 1)
    if (token.type === 'SansaAddressLiteral') selectorPairs(source, start.offset, end.offset, pair)
    if (token.type === 'String' && start.line !== end.line &&
        tokens[i - 1]?.type === 'RightAngle' && source.slice(start.offset - 1, start.offset + 1) === '>`')
      add(start.line, start.offset + 1, end.offset - 1)
  }
  // Auto-closed symbols and identities are empty until a name is typed.
  for (const error of errors) {
    const empty = error.code === 'INVALID_SYMBOLIC_LITERAL' ? '||'
      : error.code === 'INVALID_STRUCTURAL_IDENTITY' ? '\\\\' : null
    if (!empty) continue
    const { start, end } = error.span
    if (source.slice(start.offset, end.offset) === empty) pair(start.offset, end.offset - 1)
  }
  for (const block of blocks.values()) delete block.key
  return { folds, pairs, nodeTags, tagCounts, attributeSites, bindingHeads, colons }
}

// SANSA selectors and their quoted payloads share a single lexer token.
export function selectorPairs(source, from, to, pair) {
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
  const first = tokens[colon + 1]
  if (!keyTypes.has(first?.type) || first.type === 'String') return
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

export function afterKey(source, allowIdentity = true) {
  const { tokens: all, errors } = tokenize(source, { ...grammar, includeComments: true })
  const last = all.at(-2)
  if (last?.type === 'LineComment' && last.span.end.offset === source.length) return false
  if (errors.some(e => e.span?.end.offset === source.length)) return false
  const tokens = all.filter(t => t.type !== 'LineComment' && t.type !== 'BlockComment')
  const key = tokens.at(-2), previous = tokens.at(-3)
  if (!key) return false
  const parent = tokens[walkPairs(source, tokens).at(-1)]
  if (key.type === 'StructuralIdentity') return allowIdentity
  if (parent?.type === 'LeftBracket' || parent?.type === 'LeftParen') {
    return key === parent || key.type === 'Comma' ||
      (key.span.end.line < tokens.at(-1).span.start.line && key.type !== 'Equals')
  }
  if (key.span.end.offset !== source.length || !keyTypes.has(key.type)) return false
  if (previous?.type === 'LeftAngle') return isNode(tokens, tokens.length - 3)
  if (previous?.type === 'Colon') {
    // Shorthand headers start with a colon. A datatype follows a key.
    return !source.slice(source.lastIndexOf('\n', previous.span.start.offset) + 1, previous.span.start.offset).trim()
  }
  if (['Equals', 'Tilde', 'TildeArrow', 'Dot'].includes(previous?.type)) return false
  if (parent && parent.type !== 'LeftBrace') return false
  return !previous || previous.span.end.line < key.span.start.line ||
    ['LeftBrace', 'Comma'].includes(previous.type)
}
