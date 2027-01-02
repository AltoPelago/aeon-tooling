import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { createDiagnosticMarker } from './host-diagnostic.js'

test('host diagnostic positions use the source line and clear on edits', () => {
  const marker = createDiagnosticMarker()
  const view = {
    state: EditorState.create({ doc: 'hello\nabc\n', extensions: [marker.extension] }),
    dispatch(spec) { this.state = this.state.update(spec).state }
  }
  const current = () => view.state.field(marker.extension)
  marker.show(view, 2, 2)
  assert.equal(current().gutter.iter().from, 6)
  assert.equal(current().marks.iter().from, 7)
  assert.equal(current().marks.iter().to, 9)
  view.dispatch({ changes: { from: 0, insert: '!' } })
  assert.equal(current(), null)
  marker.show(view, 3, 42)
  assert.equal(current().marks.iter().from, view.state.doc.length)
  marker.show(view, 0)
  assert.equal(current(), null)
  marker.show(view, 1)
  marker.show(view, null)
  assert.equal(current(), null)
})
