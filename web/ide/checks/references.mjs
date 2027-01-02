import { groupAt, navigation, setNavigation } from '../navigation.js'
import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import test from 'node:test'
import assert from 'node:assert/strict'

export function checkReferences(analyze, suggestions) {
  function lookup(doc) {
    const { navigation, diagnostics } = analyze(doc)
    assert.deepEqual(diagnostics, [])
    const hits = structuredClone(navigation)
    return offset => groupAt(hits, offset)
  }

  test('a named node and its references point to the tag token', () => {
    for (const name of ['card', '"card"']) {
      const doc = '<' + name + '>\nx = ~card'
      const at = lookup(doc)
      assert.equal(at(2), at(doc.indexOf('~')))
      assert.deepEqual(at(2).definition, { from: 1, to: 1 + name.length })
    }
  })

  test('navigation groups direct clone and pointer uses by exact key across nested paths', () => {
    const doc = 'a = { name = "🌍" }\nb = { name = 2 }\nx = ~a.name\ny = ~>a.name\nz = ~b.name\nc = ~x'
    const at = lookup(doc)
    const name = at(doc.indexOf('name'))
    assert.equal(name.path, '$.a.name')
    assert.deepEqual(name.references.map(r => [r.kind, doc.slice(r.from, r.to)]),
      [['clone', '~a.name'], ['pointer', '~>a.name']])
    assert.equal(at(doc.indexOf('~a')), name)
    assert.equal(at(doc.indexOf('~>a') + '~>a.name'.length), name)
    assert.equal(at(doc.indexOf('~b')).path, '$.b.name')
    assert.equal(at(doc.indexOf('~x')).path, '$.x')
    assert.equal(at(doc.indexOf('🌍')), null)
  })

  test('quoted keys, list positions, metadata declarations and references keep precise source offsets', () => {
    const doc = [
      'group = { "full name" = "Ada" }', 'items = [{ x = 3 }, { x = 4 }]',
      'entry@{ref = ~items[1].x} = 1', 'a = ~group.["full name"]',
      'b = ~>entry.@.ref', 'c = ~items[0]', 'd = [~items[0].x, ~items[1].x]'
    ].join('\n')
    const at = lookup(doc)
    function target(text, expected, count) {
      const group = at(doc.indexOf(text))
      assert.equal(group.definition.from, doc.indexOf(expected))
      assert.equal(group.references.length, count)
    }
    target('~group', '"full name"', 1)
    target('~items[1]', 'x = 4', 2)
    target('~items[0].x', 'x = 3', 1)
    target('~items[0]', '{ x = 3', 1)
    target('~>entry', 'ref =', 1)
  })

  test('literal lookalikes, SANSA values and gaps inside reference paths are not uses', () => {
    const doc = 'a = 1\ns = "~a"\np = $.a\n// ~a\nx = ~ /* note */ a'
    const at = lookup(doc)
    assert.equal(at(0).references.length, 1)
    for (const offset of [doc.indexOf('~a'), doc.indexOf('$.a'), doc.lastIndexOf('~a'), doc.indexOf('note')]) {
      assert.equal(at(offset), null)
    }
    assert.equal(at(doc.length), at(0))
  })

  test('unresolved, self and forward references never invent navigation targets', () => {
    for (const doc of ['a = ~missing', 'a = ~a', 'a = ~b\nb = 1']) {
      assert.equal(groupAt(analyze(doc).navigation, doc.indexOf('~')), null)
    }
  })

  test('highlights follow the cursor and clear synchronously on edits', () => {
    const doc = 'a = 1\nb = ~a\nc = ~>a'
    let state = EditorState.create({ doc, extensions: navigation().extensions })
    function marks(spec) {
      state = state.update(spec).state
      const found = []
      for (const set of state.facet(EditorView.decorations)) {
        if (typeof set === 'function') continue
        for (const it = set.iter(); it.value; it.next()) found.push(state.sliceDoc(it.from, it.to))
      }
      return found
    }
    assert.deepEqual(marks({ effects: setNavigation.of(analyze(doc).navigation) }), ['a', '~a', '~>a'])
    assert.deepEqual(marks({ selection: { anchor: doc.indexOf('b') } }), [])
    assert.deepEqual(marks({ selection: { anchor: doc.length } }), ['a', '~a', '~>a'])
    assert.deepEqual(marks({ changes: { from: 0, insert: 'x' } }), [])
  })

  function complete(before, after = '') {
    const result = analyze(before + after)
    return suggestions(before.split('\n').at(-1), result, false, before.length)
  }

  test('clone and pointer completion stop at the reference, including inside objects', () => {
    for (const operator of ['~', '~>']) {
      const before = 'top = "🌍"\nobj = { first = 1, copy = ' + operator
      const after = '\n later = 2 }\nlast = true'
      for (const prefix of ['', 'o', 'obj.', 'obj.first']) {
        const { options, prefix: replacement } = complete(before + prefix, after)
        assert.equal(replacement, prefix)
        assert.deepEqual(options.map(o => o.label), ['top', 'obj.first'])
        for (const option of options) assert.deepEqual(analyze(before + option.label + after).diagnostics, [])
      }
    }
  })

  test('recovery keeps compiler key limits when a missing target hides the next key', () => {
    const make = length => 'a = ~\n' + 'x'.repeat(length) + ' = { child = 1 }\ncopy = ~'
    assert.ok(complete(make(256)).options.some(o => o.label.endsWith('.child')))
    assert.ok(!complete(make(2048)).options.some(o => o.label.endsWith('.child')))
  })

  test('editing a path filters only the prefix and replaces the entire target', () => {
    for (const op of ['~', '~>']) {
      const before = 'root = { "first name" = 1 }\nitems = [1,2]\nnext = 3\ncopy = ' + op
      for (const suffix of ['wrong', 'root.["first name"]', 'items[0]', '["quoted"]']) {
        const after = suffix + ' // keep'
        const result = complete(before, after)
        assert.equal(result.prefix, '')
        const choice = result.options.find(o => o.label === 'next')
        const state = EditorState.create({ doc: before + after, selection: { anchor: before.length } })
        const view = { state, dispatch(spec) { this.state = this.state.update(spec).state } }
        choice.apply(view, choice, before.length, before.length)
        assert.equal(view.state.doc.toString(), before + 'next // keep')
      }
    }
  })

  test('replace complete attribute paths and keep trailing comments', () => {
    for (const operator of ['~', '~>']) {
      const before = 'ok = 1\na@{ ns = "alto.v1" } = 3\ncopy = ' + operator
      const target = 'a.@.ns'
      const result = analyze(before + target + ' // keep')
      assert.deepEqual(result.diagnostics, [])
      assert.equal(result.ranges.get(before.length), before.length + target.length)
    }
  })

  test('each reference in a document has its own cutoff', () => {
    const first = 'a = 1\nb = ~'
    const second = 'a\nc = 2\nd = ~>'
    const last = 'c\ne = 3'
    assert.deepEqual(complete(first, second + last).options.map(o => o.label), ['a'])
    assert.deepEqual(complete(first + second, last).options.map(o => o.label), ['a', 'b', 'c'])
    assert.deepEqual(complete('first = ~', '\nlater = 1').options, [])
  })

  test('quoted members use compilable paths and reference text stays literal', () => {
    const start = 'group = { "first name" = "Ada" }\ncopy = '
    const { options } = complete(start + '~')
    assert.equal(options.length, 2)
    for (const option of options) assert.deepEqual(analyze(start + '~' + option.label).diagnostics, [])
    assert.equal(complete(start + '"~', '"'), undefined)
    assert.equal(complete(start + '0 // ~>'), undefined)
  })
}
