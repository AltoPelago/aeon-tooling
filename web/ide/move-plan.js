import { compile } from '@altopelago/aeon-core'
import { formatReferenceTargetPath, indexReferenceOrder } from '@altopelago/aeon-aes'
import { tokenize } from '@altopelago/aeon-lexer'
import { parse } from '@altopelago/aeon-parser'
import { grammar } from './grammar.js'

const fail = message => ({ ok: false, message })
const start = t => t.span.start.offset
const end = t => t.span.end.offset
const comment = t => t?.comment && t.comment.channel !== 'host'

// An inline block immediately after a delimiter introduces the next item.
function prefix(tokens, i) {
  return tokens[i]?.type === 'BlockComment' &&
    ['Comma', 'LeftBrace', 'LeftBracket', 'LeftParen'].includes(tokens[i - 1]?.type) &&
    tokens[i].span.end.line === tokens[i + 1]?.span.start.line &&
    !['EOF', 'RightBrace', 'RightBracket', 'RightParen'].includes(tokens[i + 1]?.type)
}

// Keep contiguous standalone comments with the next item. A same-line
// comment travels with the preceding item, even when it follows a comma.
function item(source, tokens, starts, ends, node) {
  let from = start(node), to = end(node)
  let i = starts.get(from), j = ends.get(to)
  if (i === undefined || j === undefined) return
  while (comment(tokens[i - 1])) {
    const prev = tokens[i - 1]
    if (prev.span.end.line + 1 < tokens[i].span.start.line ||
        (tokens[i - 2]?.span.end.line === prev.span.start.line && !prefix(tokens, i - 1))) break
    from = start(prev)
    i--
  }
  const comma = tokens[j + 1]?.type === 'Comma' && tokens[j + 1].span.start.line === node.span.end.line
    ? end(tokens[++j]) : to
  let last = comma
  while (comment(tokens[j + 1]) && !prefix(tokens, j + 1) && tokens[j + 1].span.start.line === tokens[j].span.end.line) {
    last = end(tokens[++j])
  }
  return { from, to, last, comma, leading: tokens[i].span.start.line < node.span.start.line,
    body: source.slice(from, to), separator: source.slice(to, comma),
    tail: source.slice(comma, last), lineComment: tokens[j].type === 'LineComment' }
}

function findPair(document, source, tokens, from, to, direction) {
  const starts = new Map(), ends = new Map()
  tokens.forEach((t, i) => {
    if (t.type !== 'EOF') {
      starts.set(start(t), i)
      ends.set(end(t), i)
    }
  })
  const part = node => item(source, tokens, starts, ends, node)
  let pair
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node.value && typeof node.value === 'object') visit(node.value)
    for (const block of node.attributes ?? []) siblings([...block.entries.values()])
    siblings(node.bindings ?? node.children ?? node.elements ?? [])
  }
  function siblings(nodes) {
    for (const [i, child] of nodes.entries()) {
      if (nodes[i + 1] && start(nodes[i + 1]) <= from) continue
      const current = part(child)
      if (!current) continue
      const before = from < current.from && /^[ \t]*$/.test(source.slice(from, current.from))
      if (from < current.from && !before) return
      if (current.last < from || (from === current.comma && current.comma > current.to && !current.tail)) continue
      if (to > current.last && source.slice(current.last, to).trim()) {
        pair = null
        return
      }
      const other = nodes[i + direction]
      pair = other ? [current, part(other)] : null
      visit(child)
      return
    }
  }
  // The header and body are separate planes. Never move across their boundary.
  siblings(document.bindings)
  return pair
}

function references(events) {
  const { claims, targets } = indexReferenceOrder(events)
  const result = new Map()
  for (const { reference, header } of claims) {
    if (header) continue
    const target = targets.get(formatReferenceTargetPath(reference.path))
    if (target) result.set(start(reference), start(target.value))
  }
  return result
}

export function planMove(source, anchor, head, direction) {
  const from = Math.min(anchor, head), to = Math.max(anchor, head)
  const options = { ...grammar, emitAnnotations: false }
  const original = compile(source, options)
  if (original.errors.length) return fail('Resolve document errors before moving structures.')
  const { tokens } = tokenize(source, { ...grammar, includeComments: true })
  const { document, errors } = parse(tokens.filter(t => !t.comment), grammar)
  if (!document || errors.length) return fail('Could not identify complete structures.')
  const pair = findPair(document, source, tokens, from, to, direction)
  if (!pair?.[1]) return fail('No adjacent sibling in that direction.')
  const [a, b] = direction === 1 ? pair : pair.reverse()
  const middle = source.slice(a.last, b.from)
  const standalone = pos => !source.slice(source.lastIndexOf('\n', pos - 1) + 1, pos).trim()
  if ((a.leading && !standalone(b.from)) || (b.leading && !standalone(a.from)) ||
      a.last > b.from || middle.replace(',', '').trim() ||
      (b.lineComment && !/^[ \t]*\n/.test(middle)) ||
      (a.lineComment && !/^[ \t]*(?:\n|$)/.test(source.slice(b.last)))) {
    return fail('Comments or separators prevent a safe move.')
  }
  const left = b.body + a.separator + b.tail
  const right = a.body + b.separator + a.tail
  const insert = left + middle + right
  const updated = compile(source.slice(0, a.from) + insert + source.slice(b.last), options)
  if (updated.errors.length) return fail(updated.errors[0].message)

  // Indexed paths can still compile after a swap while pointing at a different
  // value. Compare the actual source targets of each clone and pointer.
  const deltaA = left.length + middle.length, deltaB = a.from - b.from
  function moved(pos) {
    if (a.from <= pos && pos < a.to) return pos + deltaA
    if (b.from <= pos && pos < b.to) return pos + deltaB
    return pos
  }
  const before = references(original.events), after = references(updated.events)
  if (before.size !== after.size || [...before].some(([use, target]) => after.get(moved(use)) !== moved(target)))
    return fail('Moving this item would change a reference target.')

  const current = direction === 1 ? a : b
  const delta = direction === 1 ? deltaA : deltaB
  function shift(pos) {
    if (pos <= current.to) return Math.max(current.from, pos) + delta
    const target = direction === 1 ? b : a
    return current.to + delta + target.separator.length +
      Math.max(0, Math.min(current.last, pos) - current.comma)
  }
  return { ok: true, changes: { from: a.from, to: b.last, insert },
    selection: { anchor: shift(anchor), head: shift(head) } }
}
