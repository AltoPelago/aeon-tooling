import test from 'node:test'
import assert from 'node:assert/strict'
import { undo } from '@codemirror/commands'
import { foldEffect, foldedRanges } from '@codemirror/language'
import { StateEffect } from '@codemirror/state'
import { editorSetup } from './editor-setup.js'
import { DocumentTabs } from './tabs.js'

function workspace() {
  const scroll = StateEffect.define()
  const view = {
    scrollDOM: { scrollTo() { view.top = 0 } },
    scrollSnapshot: () => scroll.of(view.top),
    setState(state) { view.state = state },
    dispatch(spec) {
      view.state = spec.state ?? view.state.update(spec).state
      if (spec.effects?.is?.(scroll)) view.top = spec.effects.value
    }
  }
  return new DocumentTabs(view, editorSetup)
}

test('same-name tabs keep separate edits, history, cursors, folds and scroll targets', () => {
  const tabs = workspace()
  const { view } = tabs
  const a = tabs.add('same.aeon', 'a = {\n  b = 1\n}')
  const b = tabs.add('same.aeon', 'x = 2', 3)
  tabs.select(a)
  view.dispatch({ changes: { from: 0, to: 1, insert: 'c' }, selection: { anchor: 1 } })
  view.dispatch({ effects: foldEffect.of({ from: 5, to: 14 }) })
  view.top = 75
  tabs.select(b)
  assert.equal(view.state.sliceDoc(), 'x = 2')
  assert.equal(view.state.selection.main.head, 3)
  assert.equal(foldedRanges(view.state).size, 0)
  assert.equal(view.top, 0)
  assert.equal(undo(view), false)
  assert.ok(tabs.changed(a))
  assert.ok(!tabs.changed(b))
  view.dispatch({ changes: { from: 4, to: 5, insert: '9' } })
  tabs.select(a)
  assert.equal(view.state.sliceDoc(), 'c = {\n  b = 1\n}')
  assert.equal(view.state.selection.main.head, 1)
  assert.equal(foldedRanges(view.state).size, 1)
  assert.equal(view.top, 75)
  assert.ok(undo(view))
  assert.ok(!tabs.changed(a))
  assert.ok(tabs.changed(b))
  tabs.select(b)
  assert.equal(view.state.sliceDoc(), 'x = 9')
})

test('closing a background tab keeps the active tab and closing the last opens a clean document', () => {
  const tabs = workspace()
  const a = tabs.add()
  const b = tabs.add()
  const c = tabs.add()
  assert.deepEqual(tabs.items.map(t => t.name), ['untitled.aeon', 'untitled-2.aeon', 'untitled-3.aeon'])
  tabs.select(b)
  assert.equal(tabs.close(a), b)
  assert.equal(tabs.active, b)
  tabs.select(tabs.close(b))
  assert.equal(tabs.active, c)
  tabs.select(tabs.close(c))
  assert.equal(tabs.items.length, 1)
  assert.equal(tabs.active.name, 'untitled.aeon')
  assert.equal(tabs.view.state.doc.length, 0)
  assert.ok(!tabs.changed(tabs.active))
})
