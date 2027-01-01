import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { insertBracket, insertCompletionText } from '@codemirror/autocomplete'
import { editorSetup } from '../editor-setup.js'
import { aeonPairs } from '../indentation.js'

export function checkNodes(analyze, suggestions) {
  function options(before, after) {
    const analysis = structuredClone(analyze(before + after))
    return suggestions(before.split('\n').at(-1), analysis, false, before.length, after)?.options ?? []
  }
  function accept(before, after, label) {
    const pos = before.length
    const option = options(before, after).find(o => o.label === label)
    const view = {
      state: EditorState.create({
        doc: before + after, selection: { anchor: pos }, extensions: [editorSetup, aeonPairs]
      }),
      dispatch(tr) {
        this.state = Array.isArray(tr) ? tr.at(-1).state : this.state.update(tr).state
      }
    }
    if (typeof option.apply === 'function') option.apply(view, option, pos, pos)
    else view.dispatch(insertCompletionText(view.state, option.apply, pos, pos))
    return view.state
  }

  test('anonymous container heads offer types and assignment templates', () => {
    const doc = 'a:name = "Bob"\n'
    for (const [left, right] of [
      ['items = [', ']'], ['items = [1, ', ']'], ['items = [\n  ', '\n]'],
      ['items = ("one", ', ')'], ['items = (\n  ', '\n)'],
      ['<page(', ')>'], ['<page:node(\n  ', '\n)>'], ['<page(<child>, ', ')>']
    ]) {
      for (const head of ['', '@{label="a"}', '\\ID\\', '\\ID\\@{}']) {
        const before = doc + left + head + ':'
        const choices = options(before, right)
        assert.ok(choices.some(o => o.label === 'string'), before)
        assert.ok(choices.some(o => o.label === 'name'), before)
        assert.ok(!choices.some(o => o.detail === 'header'), before)
        assert.deepEqual(options(before, ' = "x"' + right).map(o => o.label), ['string', 'name'])
        const result = accept(before + 'string', right, '= ""')
        assert.equal(result.sliceDoc(), before + 'string = ""' + right)
        assert.deepEqual(analyze(result.sliceDoc()).diagnostics, [], before)
      }
    }
  })

  test('node heads retain :node after structural identities or attributes', () => {
    for (const head of ['<tag', '<tag\\ID\\', '<tag@{}', '<tag\\ID\\@{id="a"}']) {
      assert.deepEqual(options(head + ':', '>').map(o => o.label), ['node'])
    }
    assert.deepEqual(options('a\\ID\\:string', '').map(o => o.label), ['= ""'])
    assert.deepEqual(options('items = [\\ID\\', ']').map(o => o.label), [])
  })

  test('node actions preserve or supply the closer and put the caret inside editable pairs', () => {
    for (const after of ['', '>']) {
      for (const label of ['@{}', '()', '>']) {
        const state = accept('<tag', after, label)
        const doc = '<tag' + (label === '>' ? '' : label) + '>'
        assert.equal(state.sliceDoc(), doc)
        assert.deepEqual(analyze(doc).diagnostics, [])
        if (label === '>') assert.equal(state.selection.main.head, doc.length)
        else {
          assert.equal(state.selection.main.head, doc.length - 2)
          const stepped = insertBracket(state, label.at(-1)).state
          assert.equal(stepped.sliceDoc(), doc)
          assert.equal(stepped.selection.main.head, doc.length - 1)
        }
      }
    }
  })

  test('node actions complete missing closers at container and sibling boundaries', () => {
    for (const [before, after] of [['<tag', ''], ['items = [<tag', ']'], ['<page(<tag', ')>'],
      ['items = [<tag', ', 1]'], ['<tag', '\nx = 1']]) {
      for (const label of ['@{}', '()', '>']) {
        let state = accept(before, after, label)
        const doc = before + (label === '>' ? '' : label) + '>' + after
        assert.equal(state.sliceDoc(), doc)
        assert.deepEqual(analyze(doc).diagnostics, [])
        if (label !== '>') {
          state = insertBracket(state, label.at(-1)).state
          state = insertBracket(state, '>').state
          assert.equal(state.sliceDoc(), doc)
          assert.equal(state.selection.main.head, doc.length - after.length)
        }
      }
    }
    assert.ok(insertBracket(accept('<tag', '()>', '@{}'), '}'))
  })

  test('node options respect tag position, existing syntax and literal boundaries', () => {
    for (const before of ['<tag', '<yes', '<"two words"', '<parent(<child']) {
      assert.deepEqual(options(before, '>').map(o => o.label), ['@{}', '()', '>'])
    }
    for (const after of ['()>', ':node>']) {
      assert.deepEqual(options('<tag', after).map(o => o.label), ['@{}'])
      assert.equal(accept('<tag', after, '@{}').sliceDoc(), '<tag@{}' + after)
    }
    for (const [before, after] of [['<tag', '@{}>'], ['<ta', 'g>'], ['a:list<string', '>'],
      ['a:Name<list <string', '>> = 2'], ['a:Name<yes<string', '>> = 2'],
      ['a:list <string', '>'], ['// <tag', ''], ['/* <tag', ' */'], ['a = "<tag', '"'],
      ['a = >`\n<tag', '\n`'], ['p = $.<"tag"', '>']]) {
      assert.ok(!options(before, after).some(o => o.nodeAction), before)
    }
    const closed = accept('<tag', ' /* keep */ >', '>')
    assert.equal(closed.sliceDoc(), '<tag /* keep */ >')
    assert.equal(closed.selection.main.head, closed.doc.length)
  })
}
