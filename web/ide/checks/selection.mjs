import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, EditorSelection } from '@codemirror/state'
import { expand, structuralSelection } from '../structural-selection.js'

export function checkSelection(selectionIndex, local = false) {
  function steps(doc, needle) {
    let state = EditorState.create({ doc, selection: { anchor: Math.min(doc.length, doc.indexOf(needle) + 1) } })
    const offsets = selectionIndex(doc), result = []
    for (;;) {
      const selection = expand(state, offsets)
      if (selection.eq(state.selection)) return result
      assert.ok(selection.main.from <= state.selection.main.from && selection.main.to >= state.selection.main.to)
      state = state.update({ selection }).state
      result.push(state.sliceDoc(selection.main.from, selection.main.to))
    }
  }

  test('expand strings, list contents, bindings and containers without duplicate steps', () => {
    const items = '"hello world", "next"', binding = 'tags:list<string> = [' + items + ']'
    const obj = '{\n  ' + binding + '\n}', doc = 'root = ' + obj + '\n'
    assert.deepEqual(steps(doc, 'hello'), ['hello', 'hello world', '"hello world"', items,
      '[' + items + ']', binding, obj, doc.trim(), doc])
    assert.ok(steps(doc, 'string').includes('list<string>'))
  })

  test('expand node attributes, children, path references and comments', () => {
    const node = '<card@{id=2}(<child>)>'
    assert.deepEqual(steps(node, 'id').slice(0, 4), ['id', 'id=2', '{id=2}', '@{id=2}'])
    assert.ok(steps(node, 'child').includes('<child>'))
    assert.deepEqual(steps('x = {name=1}\ny = ~x.name', 'name').slice(0, 2), ['name', 'name=1'])
    assert.deepEqual(steps('x = {name=1}\ny = ~x.name', '.name').slice(0, 3),
      ['name', '~x.name', 'y = ~x.name'])
    assert.deepEqual(steps('/# hello {world} #/\nx=1', 'world').slice(0, 3),
      ['world', 'hello {world}', '/# hello {world} #/'])
  })

  test('unclosed outer objects retain matched inner structures', () => {
    assert.ok(steps('outer={a=["abc", 123]', 'abc').includes('["abc", 123]'))
    assert.deepEqual(steps('', ''), [])
  })

  if (local) test('header and prose ranges include complete bindings', () => {
    const doc = ':aeon = {\n  profile = "aeon.gp.profile.v1"\n}\nbrief:prose = >`hello world`'
    assert.ok(steps(doc, 'profile').includes('profile = "aeon.gp.profile.v1"'))
    assert.ok(steps(doc, 'world').includes('>`hello world`'))
  })

  test('shrink restores merged selections, direction and main index until a manual change', async () => {
    const doc = 'a = "blue green"'
    const original = EditorSelection.create([EditorSelection.range(8, 6), EditorSelection.cursor(12)], 1)
    const controller = structuralSelection({ postMessage({ selectionId, source }) {
      queueMicrotask(() => controller.receive({ selectionId, offsets: selectionIndex(source) }))
    } })
    const view = {
      state: EditorState.create({ doc, selection: original, extensions: [
        EditorState.allowMultipleSelections.of(true), controller.extensions
      ] }),
      dispatch(spec) { this.state = this.state.update(spec).state }
    }
    const run = grow => controller.run(view, grow)
    const stale = run(true)
    view.dispatch({ selection: { anchor: 0 } })
    const fresh = run(true)
    assert.deepEqual(await Promise.all([stale, fresh]), [false, true])
    view.dispatch({ selection: original })
    controller.reset()
    assert.deepEqual(await Promise.all([run(true), run(true)]), [true, true])
    assert.equal(view.state.selection.ranges.length, 1)
    assert.equal(await run(false), true)
    assert.equal(view.state.selection.ranges.length, 2)
    assert.equal(await run(false), true)
    assert.deepEqual(view.state.selection.toJSON(), original.toJSON())
    assert.equal(await run(false), false)
    await run(true)
    view.dispatch({ selection: { anchor: 2 } })
    assert.equal(await run(false), false)
    await run(true)
    view.dispatch({ changes: { from: 0, insert: ' ' } })
    assert.equal(await run(false), false)
  })
}
