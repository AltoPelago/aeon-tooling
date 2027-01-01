import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { insertBracket } from '@codemirror/autocomplete'
import { editorSetup } from '../editor-setup.js'
import { aeonPairs } from '../indentation.js'

export function checkSansa(analyze, suggestions) {
  function complete(before, after = '') {
    const result = structuredClone(analyze(before + after))
    return suggestions(before.split('\n').at(-1), result, false, before.length, after)
  }
  function labels(before, after) {
    return complete(before, after)?.options.map(o => o.label) ?? []
  }
  function accept(before, after, label) {
    const { prefix, options } = complete(before, after)
    const option = options.find(o => o.label === label)
    const view = {
      state: EditorState.create({
        doc: before + after, selection: { anchor: before.length }, extensions: [editorSetup, aeonPairs]
      }),
      dispatch(tr) {
        this.state = Array.isArray(tr) ? tr.at(-1).state : this.state.update(tr).state
      }
    }
    option.apply(view, option, before.length - prefix.length, before.length)
    return view.state
  }

  test('quoted SANSA keys resolve the same children and indices as bare keys', () => {
    const doc = 'a = { list = [1, 2] }\np = $.["a"].'
    assert.ok(labels(doc).includes('list'))
    assert.ok(labels(doc + 'list').includes('[]'))
    assert.deepEqual(labels(doc + 'list[', ']'), ['0', '1'])
  })

  test('SANSA pairs can be inserted immediately before comments', () => {
    for (const [before, after, label] of [
      ['a = [1, 2]\np = $.a', '//note', '[]'],
      ['p = $.', '/*note*/', '[""]']
    ]) {
      const state = accept(before, after, label)
      assert.equal(state.sliceDoc(), before + label + after)
      assert.equal(state.selection.main.head, before.length + label.length / 2)
    }
  })

  test('SANSA prioritizes the document root and inserts editable selectors after a dot', () => {
    for (const line of ['path:sansa', 'path:sansa = ']) {
      const { options } = complete(line)
      assert.ok(options.find(o => o.label.includes('$')).boost > options.find(o => o.label.includes('?')).boost)
    }
    for (const root of ['$', '?']) {
      const before = 'path:sansa = ' + root + '.'
      for (const selector of ['<"">', '[""]', '("")']) {
        const pair = accept(before, '', selector)
        assert.equal(pair.sliceDoc(), before + selector)
        const pos = pair.selection.main.head
        assert.equal(pos, before.length + 2)
        let state = pair.update(pair.replaceSelection('name')).state
        for (const closer of selector.slice(2)) state = insertBracket(state, closer).state
        assert.equal(state.sliceDoc(), before + selector.replace('""', '"name"'))
        assert.deepEqual(analyze(state.sliceDoc()).diagnostics, [])
        assert.deepEqual(labels(state.sliceDoc()), [])
      }
    }
  })

  test('rooted SANSA completion follows direct children, quoted keys and list indices', () => {
    const doc = 'a = { list = [1, 2, 3], "my.key" = { rows = [{ title = "One" }] } }\npath:sansa = '
    const dot = doc + '$.'
    assert.ok(analyze(dot).diagnostics.length)
    assert.ok(labels(dot).includes('a'))
    assert.ok(!labels(dot).includes('path'))
    assert.ok(!labels(dot).includes('list'))
    assert.ok(labels(doc + '$.a.').includes('["my.key"]'))
    assert.equal(complete(doc + '$.a.li').prefix, 'li')
    assert.ok(labels(doc + '$.a.["my.key"].rows[0].').includes('title'))
    const list = doc + '$.a.list'
    const pair = accept(list, '', '[]')
    assert.equal(pair.sliceDoc(), list + '[]')
    assert.equal(pair.selection.main.head, list.length + 1)
    assert.deepEqual(labels(list + '[', ']'), ['0', '1', '2'])
    const choice = accept(list + '[', ']', '1')
    assert.equal(choice.sliceDoc(), list + '[1]')
    assert.equal(choice.selection.main.head, choice.doc.length)
    assert.deepEqual(analyze(choice.sliceDoc()).diagnostics, [])
    assert.deepEqual(labels(list + '[1]'), [])
    assert.ok(!labels(doc + '$.unknown').includes('[]'))
    assert.ok(!labels(doc + '?.a.list').includes('[]'))
  })

  test('SANSA suggestions respect literal boundaries and bound large index menus', () => {
    assert.deepEqual(labels('text = "$.', '"'), [])
    assert.deepEqual(labels('// path = $.'), [])
    assert.deepEqual(labels('/* path = $.', ' */'), [])
    assert.deepEqual(labels('a = 1\ncopy = ~$.'), [])
    const list = 'items = [' + Array(80).fill('1').join(',') + ']\npath = $.items['
    assert.equal(labels(list, ']').length, 50)
    assert.deepEqual(labels('items = []\npath = $.items[', ']'), [])
    assert.ok(labels('obj = { path = $.', ' }\nlater = 2').includes('later'))
  })
}
