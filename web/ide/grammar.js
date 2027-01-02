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
