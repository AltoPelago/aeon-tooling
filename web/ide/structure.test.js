import { analyze } from './analysis.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { insertBracket } from '@codemirror/autocomplete'
import { foldable, foldEffect, foldedRanges, unfoldEffect } from '@codemirror/language'
import { aeonPairs, insertAttributes, insertIdentity } from './indentation.js'
import { editorSetup, setFolds, setPairs, pairDecorations } from './editor-setup.js'
import { afterKey, foldRanges } from './structure.js'

test('@ inserts an editable brace pair after binding keys and node tags', () => {
  for (const prefix of ['title', '  "my key"', 'obj = {\n  x', '<scene', 'on', ':profile']) {
    const head = prefix.length
    const suffix = prefix === '<scene' ? '>' : ':string = "ok"'
    const state = EditorState.create({
      doc: prefix + suffix, selection: { anchor: head }, extensions: [editorSetup, aeonPairs]
    })
    let result
    const view = { state, dispatch: transactions => { result = transactions.at(-1).state } }
    assert.equal(insertAttributes(view, head, head, '@'), true, prefix)
    assert.equal(result.sliceDoc(), prefix + '@{}' + suffix)
    assert.equal(result.selection.main.head, head + 2)
    const closed = insertBracket(result, '}').state
    assert.equal(closed.sliceDoc(), result.sliceDoc())
    assert.equal(closed.selection.main.head, head + 3)
  }
})

test('@ stays literal in comments, prose, strings, references, values and datatypes', () => {
  for (const source of ['// title', 'x = >`\n  word', 'x = "me', 'x = ~name', 'x = ~>name',
    'x = true', 'x:string', 'x:list<string', 'x = [\n  "text"', 'x = "test"', '']) {
    assert.equal(afterKey(source), false, source)
  }
})

const source = '<scene (\n  {\n    tags:list<string> = [\n      "}"\n    ]\n    msg = >`\n      <node> ]\n    `\n  }\n)>'

test('folds cover multiline nodes, objects, lists and prose without swallowing delimiters', () => {
  const folds = foldRanges(source)
  assert.equal(folds.size, 4)
  for (const [line, left, right] of [[1, '<scene', '>'], [2, '{', '}'], [3, '[', ']'], [6, '>`', '`']]) {
    const { from, to } = folds.get(line)
    assert.ok(source.slice(0, from).endsWith(left))
    assert.ok(source.slice(to).startsWith(right))
  }
  for (const doc of ['// {\n// }', 'x = { a = 1 }', 'x:list<\nstring> = []', 'x = {\na = 1', 'text = `\n{\n}`'])
    assert.equal(foldRanges(doc).size, 0, doc)
})

test('nested folds survive reopening parents and stale ranges clear on edit', () => {
  let state = EditorState.create({ doc: source, extensions: editorSetup })
  const folds = foldRanges(source)
  state = state.update({ effects: setFolds.of(folds) }).state
  const line = state.doc.line(3)
  assert.deepEqual(foldable(state, line.from, line.to), folds.get(3))
  for (const effect of [foldEffect.of(folds.get(3)), foldEffect.of(folds.get(1)), unfoldEffect.of(folds.get(1))])
    state = state.update({ effects: effect }).state
  assert.equal(foldedRanges(state).size, 1)
  assert.equal(state.sliceDoc(), source)
  state = state.update({ changes: { from: 0, insert: ' ' } }).state
  assert.equal(foldable(state, 0, state.doc.line(1).to), null)
})

function highlighted(state) {
  const positions = []
  pairDecorations(state).between(0, state.doc.length, (from, to, mark) => {
    assert.equal(to, from + 1)
    assert.equal(mark.spec.class, 'cm-matchingBracket')
    positions.push(from)
  })
  return positions
}

test('each side of either delimiter highlights the pair and edits invalidate it', () => {
  for (const value of ['<scene>', '"a\\"🌍"', "'a'", '`a`', '|ready|', '||', '<>', '""', "''", '``', '[]', '{}', '()']) {
    const doc = 'x = ' + value
    const end = doc.length - 1
    let state = EditorState.create({ doc, extensions: editorSetup })
    state = state.update({ effects: setPairs.of(structuredClone(analyze(doc).pairs)) }).state
    for (const anchor of [4, 5, end, end + 1]) {
      state = state.update({ selection: { anchor } }).state
      assert.deepEqual(highlighted(state), [4, end], value)
    }
    state = state.update({ selection: { anchor: 4, head: end + 1 } }).state
    assert.deepEqual(highlighted(state), [])
    state = state.update({ changes: { from: 4, to: end + 1, insert: 'text' }, selection: { anchor: 4 } }).state
    assert.deepEqual(highlighted(state), [])
  }
})

test('nested delimiters ignore escapes, comments, pointers and prose markers', () => {
  const doc = '<scene(>`inside <x> |y|\n`, <child>, "a\\"b")> // <fake>\nref = ~>x'
  const { pairs } = analyze(doc)
  assert.equal(pairs.get(0), doc.indexOf('> //'))
  assert.equal(pairs.get(doc.indexOf('<child')), doc.indexOf('>, "'))
  assert.equal(pairs.get(doc.indexOf('`')), doc.lastIndexOf('`'))
  for (const text of ['>`', '<x>', '|y|', '<fake>', '>x', '"b']) assert.ok(!pairs.has(doc.indexOf(text)), text)
  const selector = 'x = $.<"a>b">'
  const matches = analyze(selector).pairs
  assert.equal(matches.get(6), selector.length - 1)
  assert.equal(matches.get(7), selector.length - 2)
  assert.equal(analyze('x:list<string> = []').pairs.get(6), 13)
})

test('anonymous metadata pairs identities and attributes without altering string escapes', () => {
  for (const prefix of ['title', '<tag', 'x = [', 'x = [1, ', 'x = (\n  ', '<page(\n  ']) {
    const view = {
      state: EditorState.create({ doc: prefix, selection: { anchor: prefix.length }, extensions: [editorSetup, aeonPairs] }),
      dispatch(tr) { this.state = (Array.isArray(tr) ? tr.at(-1) : tr).state }
    }
    const type = (handler, char) => {
      const pos = view.state.selection.main.head
      return handler(view, pos, pos, char)
    }
    assert.ok(type(insertIdentity, '\\'), prefix)
    assert.equal(view.state.sliceDoc(), prefix + '\\\\')
    view.dispatch(view.state.update(view.state.replaceSelection('A1')))
    assert.ok(type(insertIdentity, '\\'))
    assert.ok(type(insertAttributes, '@'))
    assert.equal(view.state.sliceDoc(), prefix + '\\A1\\@{}')
  }
  for (const prefix of ['x = ["abc', 'x = [// comment', 'x = [/*', 'x = [:string', '<page("text"'])
    assert.equal(afterKey(prefix), false, prefix)
})

test('completed comments preserve metadata positions and active comments stay literal', () => {
  for (const doc of ['/* note */ title', 'obj = {/* note */ title', '< /* note */ tag',
    'items = [/*ok*/ ', 'items = [1, /* note */ ', '<page(/* note */ ', 'items = [// note\n  ']) {
    assert.ok(afterKey(doc), doc)
    assert.ok(afterKey(doc, false), doc)
  }
  for (const doc of ['items = [// hi', 'items = [/* hi', 'items = ["text', 'items = [1 /* note */ '])
    assert.equal(afterKey(doc), false, doc)
})

test('a node accepts identity and attributes before existing children', () => {
  const view = {
    state: EditorState.create({ doc: '<tag()>', selection: { anchor: 4 }, extensions: [editorSetup, aeonPairs] }),
    dispatch(tr) { this.state = (Array.isArray(tr) ? tr.at(-1) : tr).state }
  }
  assert.ok(insertIdentity(view, 4, 4, '\\'))
  view.dispatch(view.state.update(view.state.replaceSelection('A')))
  assert.ok(insertIdentity(view, 6, 6, '\\'))
  assert.ok(insertAttributes(view, 7, 7, '@'))
  assert.equal(view.state.sliceDoc(), '<tag\\A\\@{}()>')
  assert.equal(view.state.selection.main.head, 9)
  assert.deepEqual(analyze(view.state.sliceDoc()).diagnostics, [])
})
