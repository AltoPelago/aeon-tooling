import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { insertBracket, deleteBracketPair } from '@codemirror/autocomplete'
import { editorSetup } from './editor-setup.js'
import { aeonPairs, indentation, literalPipe } from './indentation.js'

function editor(doc = '', selection = { anchor: doc.length }) {
  return EditorState.create({ doc, selection, extensions: [editorSetup, aeonPairs, indentation] })
}

function type(state, text) {
  for (const ch of text) {
    state = (insertBracket(state, ch) ?? state.update(state.replaceSelection(ch))).state
  }
  return state
}

test('auto-close AEON delimiters and step over their partners', () => {
  for (const [open, close] of ['{}', '[]', '()', '<>', '""', "''", '``', '||']) {
    const paired = type(editor(), open)
    assert.equal(paired.sliceDoc(), open + close)
    assert.equal(paired.selection.main.head, 1)
    const done = type(paired, close)
    assert.equal(done.sliceDoc(), open + close)
    assert.equal(done.selection.main.head, 2)
    assert.ok(deleteBracketPair({ state: paired, dispatch: tr => assert.equal(tr.newDoc.length, 0) }))
  }
})

test('nested nodes, type arguments, prose and pointers keep their delimiters', () => {
  for (const source of ['<scene (<entity>)>', 'ids:list<string> = ["a"]', 'brief:prose = >`Hi`', 'ptr = ~>mission']) {
    assert.equal(type(editor(), source).sliceDoc(), source)
  }
  assert.equal(type(editor(), '<node').sliceDoc(), '<node>')
  assert.equal(type(editor('brief:prose = >'), '`').sliceDoc(), 'brief:prose = >``')
})

test('wrap selected text without replacing it', () => {
  const state = type(editor('scene', { anchor: 0, head: 5 }), '<')
  assert.equal(state.sliceDoc(), '<scene>')
  assert.equal(state.sliceDoc(state.selection.main.from, state.selection.main.to), 'scene')
})

test('pipes wrap a selection and complete symbols without a duplicate closer', () => {
  const wrapped = type(editor('ready', { anchor: 0, head: 5 }), '|')
  assert.equal(wrapped.sliceDoc(), '|ready|')
  const symbol = type(editor(), 'state:symbol = |ready|')
  assert.equal(symbol.sliceDoc(), 'state:symbol = |ready|')
  assert.equal(symbol.selection.main.head, symbol.doc.length)
})

test('pipes stay literal in text and comments but pair in symbol values', () => {
  for (const doc of ['title = "a ', 'body = `a ', '// note ', '/* note ',
    'x = $.["a ', 'x = $.<"', 'x = $.("', 'x = ?.["']) {
    const view = { state: editor(doc), dispatch(tr) { this.state = tr.state } }
    assert.equal(literalPipe(view, doc.length, doc.length, '|'), true)
    assert.equal(view.state.sliceDoc(), doc + '|')
  }
  const state = editor('tag:symbol = ')
  assert.equal(literalPipe({ state }, state.doc.length, state.doc.length, '|'), false)
})
