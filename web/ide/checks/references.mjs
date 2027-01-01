import { EditorState } from '@codemirror/state'
import test from 'node:test'
import assert from 'node:assert/strict'

export function checkReferences(analyze, suggestions) {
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
