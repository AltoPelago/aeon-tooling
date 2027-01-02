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
  return new DocumentTabs({ view, extensions: editorSetup, setState: state => view.setState(state) })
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

test('reload restores open drafts, loaded baselines, selections, scroll and folded ranges', () => {
  const tabs = workspace()
  const a = tabs.add('a.aeon', 'a = {\n  b = 1\n}')
  tabs.select(a)
  tabs.view.dispatch({ effects: foldEffect.of({ from: 5, to: 14 }) })
  tabs.view.scrollDOM.scrollTop = 90
  const b = tabs.add('draft.aeon')
  tabs.select(b)
  tabs.view.dispatch({ changes: { from: 0, insert: 'draft = {' }, selection: { anchor: 2, head: 5 } })
  const fresh = workspace()
  fresh.select(fresh.restore(structuredClone(tabs.capture())))
  assert.equal(fresh.active.name, 'draft.aeon')
  assert.ok(fresh.changed(fresh.active))
  assert.equal(fresh.view.state.sliceDoc(), 'draft = {')
  assert.deepEqual(fresh.view.state.selection.toJSON(), tabs.view.state.selection.toJSON())
  fresh.select(fresh.items[0])
  assert.equal(fresh.active.scrollTop, 90)
  assert.equal(foldedRanges(fresh.view.state).size, 1)
  assert.ok(!fresh.changed(fresh.active))
  assert.throws(() => fresh.restore({ documents: [{ type: 'future-editor' }] }))
  assert.equal(fresh.items.length, 2)
})

test('a replacement after simultaneous closes opens as a clean empty tab', () => {
  const tabs = workspace()
  const blank = tabs.blankRecord()
  tabs.select(tabs.restore({ version: 1, active: blank.id, documents: [blank] }))
  assert.equal(tabs.active.name, 'untitled.aeon')
  assert.equal(tabs.view.state.doc.length, 0)
  assert.ok(!tabs.changed(tabs.active))
})
