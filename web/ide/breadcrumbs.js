import { location } from './navigation.js'

// Find the last declaration starting before the caret, then follow parent
// links to leave completed siblings. No document scan on cursor movement.
export function breadcrumbsAt(state, rows, pos = state.selection.main.head) {
  if (!Number.isInteger(pos) || pos < 0 || pos > state.doc.length) return []
  let lo = 0, hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (rows[mid].from <= pos) lo = mid + 1
    else hi = mid
  }
  const result = []
  for (let i = lo - 1; i >= 0; i = rows[i].parent) {
    const row = rows[i]
    if (pos <= row.to) {
      const { label, path, type } = row
      result.push({ label, path, type, ...location(state, row) })
    }
  }
  return result.reverse()
}
