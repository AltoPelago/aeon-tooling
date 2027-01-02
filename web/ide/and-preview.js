// Worker-side only. Translate &ND spans back to the original UTF-16 offsets.
// Each decoration stays within one source line, even for multiline blocks.
const options = {
  version: 'v1', mode: 'strict', includeSpans: true,
  budgets: { maxDocumentSize: 65536, maxInlineDepth: 32, maxNestingDepth: 32 }
}

// Group only for display. Completions and editing still use individual lexer sites.
export function previewSites(source, comments, parseAnd) {
  const sites = []
  if (!parseAnd) return sites
  for (let i = 0; i < comments.length; i++) {
    const first = comments[i]
    let last = first
    const start = i
    if (first.line) {
      while (comments[i + 1]?.line &&
             /^\r?\n[ \t]*$/.test(source.slice(last.to, comments[i + 1].from - 3))) {
        last = comments[++i]
      }
    } else if (source.slice(first.to, first.to + 2) !== '#/') continue

    const site = { ...first, to: last.to }
    if (site.to - site.from > options.budgets.maxDocumentSize) continue
    const lines = []
    if (site.line) {
      for (let j = start; j <= i; j++) {
        const { from, to } = comments[j]
        lines.push({ from, text: source.slice(from, to) })
      }
    } else {
      let from = site.from
      for (const text of source.slice(from, site.to).split('\n')) {
        lines.push({ from, text })
        from += text.length + 1
      }
    }
    // A preview failure must never discard the AEON analysis.
    try {
      const preview = previewRanges(source, site, lines, parseAnd)
      if (preview.length) sites.push({ ...site, preview })
    } catch { /* Leave unsupported markup in source form. */ }
  }
  return sites
}

function previewRanges(source, site, lines, parseAnd) {
  const margin = lines.find(line => line.text.trim())?.text.match(/^[ \t]*/)[0] ?? ''
  for (const line of lines) {
    if (!line.text.startsWith(margin)) continue
    line.from += margin.length
    line.text = line.text.slice(margin.length)
  }
  const ranges = []
  function mark(from, to, name) {
    if (from >= to) return
    if (!(from >= site.from && to <= site.to) || source.slice(from, to).includes('\n')) return
    ranges.push([from, to, name])
  }
  function whole(line, name) {
    mark(line.from, line.from + line.text.length, name)
  }
  function render(lines, root = false) {
    const result = parseAnd(lines.map(line => line.text).join('\n'), options)
    if (!result.ok || result.version !== 'v1') return
    if (root) for (const line of lines) whole(line, 'nd-preview')
    function visit(node, table = false) {
      const span = node.span
      const first = span && lines[span.startLine - 1]
      const from = first && first.from + span.startColumn - 1
      const to = first && from + span.endOffset - span.startOffset
      function blockLines() { return lines.slice(span.startLine - 1, span.endLine) }
      switch (node.type) {
        case 'strong': case 'emphasis': case 'code': case 'link': {
          if (!first || span.startLine !== span.endLine || to > first.from + first.text.length) return
          const opener = { strong: '[* ', emphasis: '[/ ', code: '[$ ', link: '[@ ' }[node.type]
          if (!source.startsWith(opener, from) || source[to - 1] !== ']') return
          const content = node.type === 'link' ? first.from + node.children[0].span.startColumn - 1 : from + 3
          // In a table, reserve the marker widths so the pipes stay aligned.
          const hide = table ? 'nd-spacer' : ''
          mark(from, content, hide)
          mark(content, to - 1, 'nd-' + node.type)
          mark(to - 1, to, hide)
          break
        }
        case 'heading':
          mark(from, from + node.level + 1, '')
          mark(from + node.level + 1, to, 'nd-heading nd-h' + node.level)
          break
        case 'list_item': {
          const marker = first.text.slice(span.startColumn - 1).match(/^(?:-|\d+\.)/)?.[0]
          if (marker) mark(from, from + marker.length, marker === '-' ? 'nd-bullet' : 'nd-number')
          break
        }
        case 'blockquote': {
          // The parser strips each quote prefix before parsing inline content.
          // Rebase those lines so spans on later lines point at the right text.
          const quoted = blockLines().map(line => {
            const length = line.text.match(/^ *(?:> ?)/)?.[0].length ?? 0
            mark(line.from, line.from + length, 'nd-quote-bar')
            return { from: line.from + length, text: line.text.slice(length) }
          })
          if (quoted[0]?.from > first.from) render(quoted)
          return
        }
        case 'horizontal_rule':
          whole(first, 'nd-rule')
          return
        case 'code_block': case 'extension_block': {
          const block = blockLines()
          block.forEach((line, i) => whole(line, i === 0 || i === block.length - 1 ? 'nd-fence' : 'nd-code'))
          return
        }
        case 'table':
          blockLines().forEach((line, i) => {
            if (i === 0) whole(line, 'nd-table-head')
            if (i === 1) whole(line, 'nd-rule')
            else for (const match of line.text.matchAll(/\\.|\|/g)) {
              if (match[0] === '|') mark(line.from + match.index, line.from + match.index + 1, 'nd-divider')
            }
          })
          for (const row of [node.header, ...node.rows]) for (const cell of row) visit(cell, true)
          return
      }
      for (const child of node.children ?? node.items ?? []) visit(child, table)
    }
    visit(result.document)
  }
  render(lines, true)
  return ranges
}
