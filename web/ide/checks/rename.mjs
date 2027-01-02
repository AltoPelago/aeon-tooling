import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'

export function checkRename(planRename) {
  function apply(doc, pos, name) {
    const result = planRename(doc, pos, name)
    assert.equal(result.ok, true, result.message)
    const state = EditorState.create({ doc })
    return state.update({ changes: result.changes }).state.sliceDoc()
  }

  test('rename checks code points and total expansion before building repeated replacements', () => {
    const doc = 'a=1\nb=[' + '~a,'.repeat(128) + '~a]'
    assert.match(planRename(doc, 0, 'x'.repeat(2048)).message, /1024/)
    assert.ok(planRename('a=1', 0, '🌒'.repeat(1024)).ok)
    assert.equal(planRename('a=1', 0, '🌒'.repeat(1025)).ok, false)
    assert.equal(planRename('a=1\nb=[' + '~a,'.repeat(8500) + '~a]', 0, 'x'.repeat(1024)).ok, false)
  })

  test('rename matches exact paths, including parent segments in descendant references', () => {
    const doc = [
      'a = { id = "🌒" }', 'other = { id = 2 }', 'copy = ~a.id', 'pointer = ~>a',
      'items = [~other.id, ~a.id]', 'alias = ~copy', 's = "~a.id"', 'path = $.a.id', '//# ~a.id'
    ].join('\n')
    assert.deepEqual(planRename(doc, doc.indexOf('~a.id') + 1), {
      ok: true, path: '$.a', name: 'a', referenceCount: 3
    })
    const expected = doc.replace('a = {', 'book = {').replace('copy = ~a.', 'copy = ~book.')
      .replace('~>a', '~>book').replace(', ~a.id]', ', ~book.id]')
    assert.equal(apply(doc, 0, 'book'), expected)
    assert.equal(apply(doc, doc.indexOf('~a.id') + 1, 'book'), expected)
    const leaf = doc.replace('id = "', 'title = "').replace('copy = ~a.id', 'copy = ~a.title')
      .replace(', ~a.id]', ', ~a.title]')
    assert.equal(apply(doc, doc.indexOf('~a.id') + 4, 'title'), leaf)
    assert.equal(apply(doc, doc.indexOf('~a.id'), 'title'), leaf)
  })

  test('rename preserves quoted keys, punctuation, comments, whitespace and indexed scope', () => {
    const doc = 'items = [{ "full name" = 1 }, { "full name" = 2 }]\nx = ~ /* keep */ items[1].["full name"]'
    assert.equal(planRename(doc, doc.length).name, 'full name')
    assert.equal(apply(doc, doc.lastIndexOf('full'), 'display name'),
      'items = [{ "full name" = 1 }, { "display name" = 2 }]\nx = ~ /* keep */ items[1].["display name"]')
    assert.equal(apply('a = 1\nx = ~$.a\ny = ~>a', 0, 'two words'),
      '"two words" = 1\nx = ~$.["two words"]\ny = ~>["two words"]')
    assert.equal(apply('a = 1\nb = ~a', 0, 'a"b'), '"a\\"b" = 1\nb = ~["a\\"b"]')
    assert.equal(apply("a = 1\nb = ~'a'", 0, 'b2'), "b2 = 1\nb = ~'b2'")
  })

  test('attribute references and named node tags can be renamed independently', () => {
    const doc = 'a = 1\n<card@{ref = ~a}>\nx = ~>card.@.ref'
    assert.equal(apply(doc, doc.lastIndexOf('ref'), 'origin'),
      'a = 1\n<card@{origin = ~a}>\nx = ~>card.@.origin')
    assert.equal(apply(doc, doc.indexOf('card'), 'page'),
      'a = 1\n<page@{ref = ~a}>\nx = ~>page.@.ref')
    assert.equal(apply(doc, 0, 'source'),
      'source = 1\n<card@{ref = ~source}>\nx = ~>card.@.ref')
  })

  test('unsafe renames never return partial changes', () => {
    for (const [doc, pos, name] of [
      ['a = 1\nb = 2', 0, 'b'], ['a = { b = 1, c = 2 }', 6, 'c'],
      ['a = 1', 0, ''], ['a = 1', 0, 'x\ny'], ['a = [1, 2]', 5, 'b'],
      ['a = "~a"', 6, 'x'], ['a = 1 // ~a', 10, 'x'], ['a = ~missing', 0, 'b'],
      ['a = 1\nx = ~', 0, 'b'], ['a = 1\na = 2', 0, 'b']
    ]) {
      const result = planRename(doc, pos, name)
      assert.equal(result.ok, false, doc)
      assert.equal(result.changes, undefined)
    }
    assert.deepEqual(planRename('a = 1', 0, 'a').changes, [])
  })
}
