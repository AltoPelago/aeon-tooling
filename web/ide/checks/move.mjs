import { test } from 'node:test'
import assert from 'node:assert/strict'

export function checkMove(planMove, local = false) {
  function move(doc, needle, expected, direction = 1) {
    const pos = doc.indexOf(needle)
    assert.ok(pos >= 0)
    const result = planMove(doc, pos, pos, direction)
    assert.equal(result.ok, true, result.message)
    const { from, to, insert } = result.changes
    assert.equal(doc.slice(0, from) + insert + doc.slice(to), expected)
    assert.equal(result.selection.head, expected.indexOf(needle))
    const back = planMove(expected, result.selection.anchor, result.selection.head, -direction)
    assert.equal(back.ok, true, back.message)
    const change = back.changes
    assert.equal(expected.slice(0, change.from) + change.insert + expected.slice(change.to), doc)
  }

  test('move whole objects, nested bindings and anonymous list objects', () => {
    const obj = 'root = {\n  a = 1\n  b = 2\n}'
    move(obj + '\ny = 3\n', 'root', 'y = 3\n' + obj + '\n')
    move(obj, 'b =', 'root = {\n  b = 2\n  a = 1\n}', -1)
    move('items=[{x=1}, {x=2}]', '{x=1}', 'items=[{x=2}, {x=1}]')
    move('items=(:string="🍓", :string="two")', '🍓', 'items=(:string="two", :string="🍓")')
  })

  test('move tags with children, nested nodes and attributes as siblings', () => {
    const card = '<card@{id=1, title="Hi"}(\n  <image>\n  <text>\n)>'
    move(card + '\n<footer>', 'card', '<footer>\n' + card)
    move(card, 'image', card.replace('<image>\n  <text>', '<text>\n  <image>'))
    move(card, 'id=', card.replace('id=1, title="Hi"', 'title="Hi", id=1'))
  })

  test('move adjacent documentation and inline comments while preserving separators and blank lines', () => {
    move('//# First\n//# More\na=1, // one\n\n/# Second #/\nb=2 // two', 'a=1',
      '/# Second #/\nb=2, // two\n\n//# First\n//# More\na=1 // one')
    move('x={a=1, /* second */ b=2}', 'a=1', 'x={/* second */ b=2, a=1}')
    move('x={a=1,b=2, c=3}', 'b=2', 'x={a=1,c=3, b=2}')
  })

  test('protect sibling boundaries and reference targets', () => {
    for (const [doc, pos, dir] of [['a=1\nb=2', 0, -1], ['a={x=1}\nb=2', 3, 1],
      ['a=1\nb=~a', 0, 1], ['a=[1,2]\nb=~a[0]', 3, 1], ['a=1\nb={', 0, 1]]) {
      assert.equal(planMove(doc, pos, pos, dir).ok, false, doc)
    }
    move('a=1\nb=~a\nc=2', 'b=', 'a=1\nc=2\nb=~a')
    assert.equal(planMove('a=1\nb=2\nc=3', 0, 7, 1).ok, false)
  })

  if (local) test('moves leave headers fixed and preserve multiline prose', () => {
    const header = ':aeon = { profile = "aeon.gp.profile.v1" }\n'
    const prose = 'note:prose = >`\n  x = { y = 2 }\n`'
    move(header + prose + '\na=1', 'note', header + 'a=1\n' + prose)
    assert.equal(planMove(header + prose, 0, 0, 1).ok, false)
  })
}
