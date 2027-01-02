import test from 'node:test'
import assert from 'node:assert/strict'
import { keymap } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { indentOnInput } from '@codemirror/language'
import { indentLess, insertNewlineAndIndent } from '@codemirror/commands'
import { indentation, tab, enterPair } from './indentation.js'

function edit(doc, selection) {
  let state = EditorState.create({ doc, selection, extensions: indentation })
  tab({ state, dispatch: tr => { state = tr.state } })
  return state
}

test('Tab adds two spaces at the cursor, even mid-line', () => {
  const state = edit('abc', { anchor: 1 })
  assert.equal(state.doc.toString(), 'a  bc')
  assert.equal(state.selection.main.head, 3)
})

test('Tab indents a reverse selection, preserving relative indentation and the following line', () => {
  const doc = 'a\n  b\nc'
  const state = edit(doc, { anchor: doc.indexOf('c'), head: 0 })
  assert.equal(state.doc.toString(), '  a\n    b\nc')
  assert.ok(state.selection.main.anchor > state.selection.main.head)
  indentLess({ state, dispatch: tr => assert.equal(tr.state.doc.toString(), doc) })
})

function enter(source) {
  const anchor = source.indexOf('|')
  let state = EditorState.create({
    doc: source.replace('|', ''), selection: { anchor }, extensions: indentation
  })
  const view = { state, dispatch: tr => { state = tr.state } }
  if (!enterPair(view)) insertNewlineAndIndent(view)
  const pos = state.selection.main.head
  return state.sliceDoc(0, pos) + '|' + state.sliceDoc(pos)
}

test('Shift-Enter opens an indented line below without moving the suffix', () => {
  for (const [input, expected] of [
    ['a = {\n  b = "text|"\n}', 'a = {\n  b = "text"\n  |\n}'],
    ['  b = "te|xt" // note', '  b = "text" // note\n  |'],
    ['a = [1, |2]', 'a = [1, 2]\n|'],
    ['a = {|', 'a = {\n  |']
  ]) {
    let state = EditorState.create({
      doc: input.replace('|', ''), selection: { anchor: input.indexOf('|') }, extensions: indentation
    })
    const binding = state.facet(keymap).flat().find(b => b.key === 'Enter')
    assert.ok(binding.shift({ state, dispatch: tr => { state = tr.state } }))
    const pos = state.selection.main.head
    assert.equal(state.sliceDoc(0, pos) + '|' + state.sliceDoc(pos), expected)
  }
})

test('Enter opens indented object and list bodies with aligned closing delimiters', () => {
  assert.equal(enter('obj = {|}'), 'obj = {\n  |\n}')
  assert.equal(enter('  items = [|]'), '  items = [\n    |\n  ]')
  assert.equal(enter('  items = [ // sensors|'), '  items = [ // sensors\n    |')
  assert.equal(enter('    "sensor"|'), '    "sensor"\n    |')
  assert.equal(enter('  items = [\n    42|]'), '  items = [\n    42\n  |]')
})

test('brackets in comments and multiline text do not add indentation', () => {
  assert.equal(enter('  // [|'), '  // [\n  |')
  assert.equal(enter('text = `example\n  {|\n`'), 'text = `example\n  {\n  |\n`')
})

test('typing a closing delimiter aligns it with the matching opener', () => {
  const doc = 'obj = {\n  data = [\n    1\n    '
  const state = EditorState.create({
    doc, selection: { anchor: doc.length }, extensions: [indentation, indentOnInput()]
  })
  const tr = state.update(state.replaceSelection(']'), { userEvent: 'input.type' })
  assert.equal(tr.newDoc.toString(), doc.slice(0, -2) + ']')
})

test('Enter expands node heads, preserving indentation and nested pairs', () => {
  assert.equal(enter('<|>'), '<\n  |\n>')
  assert.equal(enter('  <scene|>'), '  <scene\n    |\n  >')
  assert.equal(enter('  <scene@{id="x"}|>'), '  <scene@{id="x"}\n    |\n  >')
  assert.equal(enter('<scene (|)>'), '<scene (\n  |\n)>')
  assert.equal(enter('<scene (\n  <child|>\n)>'), '<scene (\n  <child\n    |\n  >\n)>')
  assert.equal(enter('<scene\n  (<child>)|>'), '<scene\n  (<child>)\n|>')
  assert.equal(enter('  <scene|'), '  <scene\n    |')
})

test('prose expands and continues at the authored indentation', () => {
  assert.equal(enter('  brief:prose = >`|`'), '  brief:prose = >`\n    |\n  `')
  assert.equal(enter('brief = >`|'), 'brief = >`\n  |')
  assert.equal(enter('brief = >`\n  text|\n`'), 'brief = >`\n  text\n  |\n`')
  assert.equal(enter('brief = >`\n  text|`'), 'brief = >`\n  text\n  |\n`')
})

test('type arguments, comments, strings and prose content are not node heads', () => {
  for (const before of ['ids:list<string', '// <scene', 'text = `<scene', 'brief = >`\n  <scene']) {
    assert.equal(enter(before + '|>'), before + '\n' + (before.includes('\n') ? '  ' : '') + '|>')
  }
  assert.equal(enter('text = `|`'), 'text = `\n|`')
})
