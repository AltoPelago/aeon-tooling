import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { breadcrumbsAt } from '../breadcrumbs.js'

export function checkBreadcrumbs(analyze, local = false) {
  function lookup(doc) {
    const state = EditorState.create({ doc })
    const rows = structuredClone(analyze(doc).breadcrumbs)
    return needle => {
      const pos = typeof needle === 'number' ? needle : doc.indexOf(needle)
      return breadcrumbsAt(state, rows, pos)
    }
  }

  test('breadcrumbs identify indexed items, quoted names, types and exact binding ranges', () => {
    const doc = 'items = [\n  { "full name":string = "Ada" },\n  { age = 42 }\n]\n\ntail = 1'
    const at = lookup(doc)
    const trail = at('Ada')
    assert.deepEqual(trail.map(c => c.label), ['items', '[0]', '"full name"'])
    assert.deepEqual(trail.map(c => c.type), ['list', 'object', 'string'])
    assert.equal(trail[2].path, '$.items[0].["full name"]')
    assert.deepEqual([trail[2].line, trail[2].column], [2, 5])
    assert.equal(doc.slice(trail[2].from, trail[2].to), '"full name":string = "Ada"')
    assert.equal(at('42').at(-1).path, '$.items[1].age')
    assert.deepEqual(at('  { age').map(c => c.label), ['items'])
    assert.deepEqual(at(doc.indexOf('tail') - 1), [])
    assert.equal(at(doc.length).at(-1).label, 'tail')
    assert.deepEqual(at(-1), [])
    assert.deepEqual(at(doc.length + 1), [])
    trail[0].label = 'changed'
    assert.equal(at('Ada')[0].label, 'items')
  })

  test('breadcrumbs retain node names, metadata owners and tuple indices', () => {
    const at = lookup('<card@{id=2}(<child@{title="abc"}>, "test")>\npair=(1, 42)')
    assert.deepEqual(at('abc').map(c => [c.label, c.kind]), [
      ['<card>', 'node'], ['[0] <child>', 'node'], ['@title', 'attribute']
    ])
    assert.equal(at('abc').at(-1).path, '$.card[0].@.title')
    assert.equal(at('42').at(-1).path, '$.pair[1]')
    assert.deepEqual(lookup('a@{tags=["a","b"]}=4')('"b"').map(c => c.label), ['a', '@tags', '[1]'])
  })

  test('breadcrumbs follow the authoring location through comments and semantic errors', () => {
    const at = lookup('name="ok"\nroot={\n  // name=1\n  copy=~name\n}')
    assert.deepEqual(at('//').map(c => c.label), ['root'])
    assert.equal(at('~name').at(-1).path, '$.root.copy')
    const invalid = lookup('root={copy=~missing}')
    assert.deepEqual(invalid('~missing').map(c => c.type), ['object', 'clone'])
  })

  if (local) test('header and body names are distinct in breadcrumb trails', () => {
    const at = lookup(':aeon = { profile = "aeon.gp.profile.v1" }\nprofile=42')
    assert.deepEqual(at('gp').map(c => c.path), [':aeon', ':profile'])
    assert.deepEqual(at('42').map(c => c.path), ['$.profile'])
  })
}
