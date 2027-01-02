import { isolateHistory } from '@codemirror/commands'
import { EditorView, keymap } from '@codemirror/view'

export function moveController(worker, onMoveError) {
  let pending, serial = 0, stopped = false
  const cancelled = { ok: false, cancelled: true, message: 'Move cancelled.' }
  function cancel() {
    pending?.resolve(cancelled)
    pending = undefined
  }
  async function move(view, direction) {
    const { state } = view
    if (stopped || state.readOnly) return { ok: false, message: 'Editor unavailable or read-only.' }
    if (state.selection.ranges.length !== 1) return { ok: false, message: 'Use a single selection to move a structure.' }
    const { anchor, head } = state.selection.main
    cancel()
    const result = await new Promise(resolve => {
      pending = { moveId: ++serial, resolve }
      worker.postMessage({ moveId: serial, source: state.doc.toString(), anchor, head, direction })
    })
    if (!result.ok) return result
    if (stopped || view.state.readOnly || state.doc !== view.state.doc ||
        !state.selection.eq(view.state.selection)) return cancelled
    const edit = view.state.update({ changes: result.changes, selection: result.selection, scrollIntoView: true,
      annotations: isolateHistory.of('full'), userEvent: 'move.structure' })
    // Redo otherwise maps the old selection through a single replacement,
    // collapsing it at the boundary. Record the new selection in the same update.
    view.dispatch([edit, edit.state.update({ selection: edit.newSelection })])
    return { ok: true }
  }
  const command = direction => view => {
    move(view, direction).then(result => {
      if (!stopped && !result.ok && !result.cancelled) {
        view.dispatch({ effects: EditorView.announce.of(result.message) })
        onMoveError?.(result.message)
      }
    })
    return true
  }
  return {
    move, cancel,
    destroy() { stopped = true; cancel() },
    receive({ moveId, result }) {
      if (moveId !== pending?.moveId) return
      pending.resolve(result)
      pending = undefined
    },
    extensions: keymap.of([
      { key: 'Mod-k ArrowUp', run: command(-1) },
      { key: 'Mod-k ArrowDown', run: command(1) }
    ])
  }
}
