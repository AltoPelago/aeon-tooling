import { tokenize } from '@altopelago/aeon-lexer'
import { parse } from '@altopelago/aeon-parser'
import { grammar, docCommentRange } from './grammar.js'
import { walkPairs, selectorPairs } from './structure.js'

// Built lazily in the worker. Send only offsets, never the syntax tree.
export function selectionIndex(source) {
  const offsets = []
  function add(from, to) {
    if (0 <= from && from < to && to <= source.length) offsets.push(from, to)
  }
  function span(site) {
    if (site) add(site.start.offset, site.end.offset)
  }
  function contents(from, to) {
    while (from < to && /\s/.test(source[from])) from++
    while (from < to && /\s/.test(source[to - 1])) to--
    add(from, to)
  }
  function pair(left, right) {
    contents(left + 1, right)
    add(left, right + 1)
  }

  const { tokens: all } = tokenize(source, { ...grammar, includeComments: true })
  const tokens = []
  for (const token of all) {
    const { type, span: site } = token
    const from = site.start.offset, to = site.end.offset
    if (type === 'LineComment' || type === 'BlockComment') {
      const doc = docCommentRange(token)
      contents(doc?.from ?? from + 2, doc?.to ?? (type === 'LineComment' ? to : to - 2))
      add(from, to)
      continue
    }
    tokens.push(token)
    if (type === 'String' || type === 'SymbolicLiteral' || type === 'StructuralIdentity') {
      add(from + 1, to - 1)
      if (source.slice(from - 1, from + 1) === '>`') add(from - 1, to)
    }
    if (type === 'SansaAddressLiteral') selectorPairs(source, from, to, pair)
    if (!/^(Left|Right)/.test(type) && !['Comma', 'Colon', 'Dot', 'Equals', 'At'].includes(type))
      add(from, to)
  }
  // Matched pairs survive even when the surrounding binding is unfinished.
  walkPairs(source, tokens, (start, end) => {
    const from = tokens[start].span.start.offset, to = tokens[end].span.end.offset
    pair(from, to - 1)
    if (tokens[start - 1]?.type === 'At') add(tokens[start - 1].span.start.offset, to)
  })

  const { document } = parse(tokens, grammar)
  const stack = [document]
  while (stack.length) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    span(node.span)
    span(node.headSpan)
    span(node.datatype?.span)
    stack.push(node.header, node.envelope, node.value)
    for (const children of [node.bindings, node.attributes, node.elements, node.children, node.entries, node.annotations]) {
      if (children instanceof Map || Array.isArray(children)) {
        for (const child of children.values()) stack.push(child)
      }
    }
  }
  add(0, source.length)
  return Uint32Array.from(offsets)
}
