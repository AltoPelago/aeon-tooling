import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'

export function checkFormat(planFormat) {
  function format(doc, ranges) {
    const result = planFormat(doc, ranges)
    assert.equal(result.ok, true, result.message)
    return EditorState.create({ doc }).update({ changes: result.changes }).state.sliceDoc()
  }

  test('formatting stops before expanding invalid nesting into indentation', () => {
    for (const n of [600, 1200]) assert.equal(planFormat('a=' + '[\n'.repeat(n) + '1' + ']'.repeat(n)).ok, false)
    assert.ok(planFormat('a=' + '[\n'.repeat(100) + '1' + ']'.repeat(100)).ok)
  })

  test('format nested values, types and references without changing line breaks', () => {
    const source = '  root={  \n\ttags : list<string>=[ "a",  "b" ]\n \ninfo={n=1,b=true}\n }\nref=~root.info.n\n'
    const expected = 'root = {\n  tags:list<string> = ["a", "b"]\n\n  info = { n = 1, b = true }\n}\nref = ~root.info.n\n'
    assert.equal(format(source), expected)
    assert.deepEqual(planFormat(expected), { ok: true, changes: [] })
  })

  test('format nodes and preserve opaque text and doc comments', () => {
    const comment = '/# [* x=y]\n  | a | b |\n#/'
    const source = 'x=<card@{id=2}(\n<child>\n)>\n' + comment + '\ny="💡  {=}"//# x=y  \n'
    assert.equal(format(source), 'x = <card@{ id = 2 }(\n  <child>\n)>\n' + comment + '\ny = "💡  {=}" //# x=y  \n')
  })

  test('format disjoint selections using nesting outside their boundaries', () => {
    const source = 'x={\na=1\nb=2\nc=3\n}'
    const ranges = [{ from: 4, to: 8 }, { from: 12, to: 15 }]
    assert.equal(format(source, ranges), 'x={\n  a = 1\nb=2\n  c = 3\n}')
    assert.equal(format(source, [{ from: 6, to: 7 }]), source)
    assert.equal(format('x=    2', [{ from: 3, to: 7 }]), 'x=    2')
  })

  test('format refuses unterminated literals', () => {
    assert.equal(planFormat('name="oops').ok, false)
  })
}
