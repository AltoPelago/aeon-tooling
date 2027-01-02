// Keep source text in the editor. The worker sends offsets and counts so
// long literals and nested containers never need to be copied for previews.
export function describe(value, declaredType) {
  const from = value.span.start.offset, to = value.span.end.offset
  let type = value.type.replace(/(Literal|Node)$/, '').toLowerCase()
  let size
  switch (value.type) {
    case 'StringLiteral': if (value.trimticks) type = 'prose'; break
    case 'DateTimeLiteral': if (value.value.includes('&')) type = 'wtc'; break
    case 'SymbolicLiteral': type = 'symbol'; break
    case 'SeparatorLiteral': type = 'sep'; break
    case 'SansaAddressLiteral': type = 'sansa'; break
    case 'CloneReference': type = 'clone'; break
    case 'PointerReference': type = 'pointer'; break
    case 'ObjectNode': size = value.bindings.length; break
    case 'ListNode': case 'TupleLiteral': size = value.elements.length; break
    case 'NodeLiteral': size = value.children.length; break
  }
  return { from, to, type, declaredType, size }
}

export function addBindingHovers(hovers, tokens, tokenAt, group, value, declaredType, named) {
  const info = describe(value, declaredType)
  group.value = info
  const { from, to, type, size } = info
  const first = tokenAt.get(from)
  function add(token, kind) {
    if (!token || token.type === 'EOF') return
    hovers.push({ from: token.span.start.offset, to: token.span.end.offset, kind, group })
  }
  if (named && group.definition.from < from) {
    const key = tokenAt.get(group.definition.from)
    add(tokens[key], 'key')
    if (tokens[key]?.type === 'Colon') add(tokens[key + 1], 'key')
  }
  // Only resolved references get a hover, using the target's group.
  if (first === undefined || type === 'clone' || type === 'pointer') return
  if (size !== undefined) {
    // Only the delimiters belong to a container. Children and comments
    // inside it must be free to supply their own information.
    add(tokens[first], 'value')
    if (type === 'node') add(tokens[first + 1], named ? 'key' : 'value')
    add(tokens[tokenAt.get(to - 1)], 'value')
    return
  }
  for (let i = first; tokens[i]?.span.start.offset < to; i++) add(tokens[i], 'value')
}
