import { EditorSelection } from '@codemirror/state'
import { isolateHistory } from '@codemirror/commands'
import { EditorView, keymap } from '@codemirror/view'

export function formatController(worker) {
  const cancelled = () => ({ ok: false, cancelled: true, message: 'Formatting cancelled.' })
  let id = 0, pending, stopped = false

  function cancel() {
    pending?.resolve(cancelled())
    pending = undefined
  }

  async function format(view, selected) {
    const { state } = view
    if (stopped || state.readOnly) return { ok: false, message: 'Editor unavailable or read-only.' }
    const ranges = selected ? state.selection.ranges.filter(r => !r.empty).map(({ from, to }) => ({ from, to })) : undefined
    if (selected && !ranges.length) return { ok: false, message: 'Select text to format.' }
    cancel()
    const result = await new Promise(resolve => {
      pending = { resolve, formatId: ++id }
      worker.postMessage({ formatId: id, source: state.doc.toString(), ranges })
    })
    if (!result.ok) return result
    const current = view.state
    if (stopped || current.readOnly || current.doc !== state.doc ||
        (selected && !state.selection.eq(current.selection))) {
      return cancelled()
    }
    if (result.changes.length) {
      const changes = current.changes(result.changes)
      const selection = EditorSelection.create(current.selection.ranges.map(range => {
        if (range.empty) return EditorSelection.cursor(changes.mapPos(range.head, 1))
        const start = changes.mapPos(range.from, -1), end = changes.mapPos(range.to, 1)
        return range.anchor === range.from ? EditorSelection.range(start, end) : EditorSelection.range(end, start)
      }), current.selection.mainIndex)
      view.dispatch({ changes, selection, annotations: isolateHistory.of('full'), userEvent: 'format' })
    }
    return { ok: true, editCount: result.changes.length }
  }

  const command = selected => view => {
    format(view, selected).then(result => {
      if (!stopped && !result.ok && !result.cancelled) view.dispatch({ effects: EditorView.announce.of(result.message) })
    })
    return true
  }
  return {
    format, cancel,
    destroy() { stopped = true; cancel() },
    receive({ formatId, result }) {
      if (pending?.formatId !== formatId) return
      pending.resolve(result)
      pending = undefined
    },
    extensions: keymap.of([
      { key: 'Shift-Alt-f', run: command(false) },
      { key: 'Mod-k Mod-f', run: command(true) }
    ])
  }
}
