// Worker-side ranges cover whole declarations, including the whitespace
// between members. Compiler targets can arrive before their parent.
export function breadcrumbIndex(source, tokens, colons, pairs) {
  const rows = []
  for (const [i, token] of tokens.entries()) {
    const from = token.span.start.offset
    if (colons.get(from) !== 'header' || tokens[i + 1]?.value !== 'aeon' ||
        tokens[i + 3]?.type !== 'LeftBrace') continue
    const close = pairs.get(tokens[i + 3].span.start.offset)
    if (close !== undefined) rows.push({
      from, to: close + 1, label: ':aeon', kind: 'header', type: 'object', path: ':aeon'
    })
  }

  function add(path, binding, value, start, type) {
    const site = binding?.span ?? value.span
    const from = site.start.offset, to = site.end.offset
    const token = tokens[start]
    if (!token || from >= to || to > source.length) return
    const spelling = t => source.slice(t.span.start.offset, t.span.end.offset)
    const slot = path.match(/\[\d+\]$/)?.[0]
    let kind = 'binding', label = spelling(token)
    if (path.startsWith(':')) {
      kind = 'header'
      label = path
    } else if (value.type === 'NodeLiteral') {
      kind = 'node'
      const tag = token.type === 'LeftAngle' ? spelling(tokens[start + 1]) : value.tag
      label = (slot ? slot + ' ' : '') + '<' + tag + '>'
    } else if (slot) {
      kind = 'index'
      label = slot
    }
    rows.push({ from, to, label, kind, path, type })
  }

  function finish() {
    rows.sort((a, b) => a.from - b.from || b.to - a.to)
    const stack = []
    for (const [i, row] of rows.entries()) {
      while (stack.length && rows[stack.at(-1)].to < row.to) stack.pop()
      row.parent = stack.at(-1) ?? -1
      const parent = rows[row.parent]
      if (parent && row.path.startsWith(parent.path + '.@.')) {
        row.kind = 'attribute'
        row.label = '@' + row.label
      }
      stack.push(i)
    }
    return rows
  }
  return { add, finish }
}
