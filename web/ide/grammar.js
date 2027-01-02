// Vite selects the same target in the UI and its module worker.
export const local = import.meta.env?.MODE === 'header-prose'
export const grammar = local ? { target: 'header-prose' } : {}

export function docCommentRange(token) {
  if (token.comment?.channel !== 'doc') return null
  const line = token.type === 'LineComment'
  const from = token.span.start.offset + (line ? 3 : 2)
  const closed = !line && token.value.length >= 4 && token.value.endsWith('#/')
  return { from, to: token.span.end.offset - (closed ? 2 : 0), line }
}

// Keep individual editable spans, but parse consecutive line comments in
// the same context as their preview. The first marker may follow AEON code.
export function groupDocComments(source, sites) {
  let previous
  for (const site of sites) {
    if (previous?.line && site.line && /^\r?\n[ \t]*$/.test(source.slice(previous.to, site.from - 3))) {
      const group = previous.group ??= { from: previous.from }
      group.to = site.to
      site.group = group
    }
    previous = site
  }
  return sites
}
