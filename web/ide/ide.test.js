import { checkSansa } from './checks/sansa.mjs'
import { checkNodes } from './checks/nodes.mjs'
import { checkDatatypes } from './checks/datatypes.mjs'
import { checkReferences } from './checks/references.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, marks } from './analysis.js'
import { example } from './example.js'
import { suggestions, hint, types } from './hints.js'

test('starter document compiles and exposes nested keys at their source locations', () => {
  const { symbols, diagnostics } = analyze(example)
  assert.deepEqual(diagnostics, [])
  const name = symbols.find(s => s.path === 'mission.name')
  assert.equal(name.depth, 1)
  assert.equal(example.slice(name.from, name.to), 'name:string = "Aurora"')
  assert.ok(symbols.every(s => !s.path.includes('*')))
})

test('syntax marks preserve UTF-16 offsets through escaped text', () => {
  const source = 'a = "🌍 &lt; <span> &"\nb = true'
  assert.deepEqual(marks(source).filter(m => m[2] === 'tok-key').map(([a,b]) => source.slice(a,b)), ['a', 'b'])
})

test('live analysis reports semantic errors at their source and clears after repair', () => {
  const source = 'name = "Nova"\ncount:int32 = "bad"\nother = ~missing'
  const { diagnostics } = analyze(source)
  const spans = Object.fromEntries(diagnostics.map(d => [d.source, source.slice(d.from, d.to)]))
  assert.deepEqual(spans, {
    MISSING_REFERENCE_TARGET: '~missing',
    DATATYPE_LITERAL_MISMATCH: 'count:int32 = "bad"'
  })
  assert.deepEqual(analyze(source.replace('"bad"', '2').replace('missing', 'name')).diagnostics, [])
  assert.equal(analyze('a = 1\na = 2').diagnostics[0].source, 'DUPLICATE_KEY')
})

test('incomplete references retain earlier symbols for completion', () => {
  const source = 'a = { b = 1 }\nx = ~'
  const { diagnostics } = analyze(source)
  assert.equal(diagnostics[0].from, source.length)
  assert.equal(diagnostics[0].to, source.length)
  const partial = source + '>a.'
  const result = suggestions('x = ~>a.', analyze(partial), false, partial.length)
  assert.equal(result.prefix, 'a.')
  assert.deepEqual(result.options.map(o => o.label), ['a','a.b'])
})

test('no suggestions inside line comments or quoted values', () => {
  assert.equal(suggestions('message = "today:', []), undefined)
  assert.equal(suggestions('a = "x" // note:', []), undefined)
})

test('quoted wildcard text is a member, while list elements are omitted', () => {
  const result = analyze('"x.*y" = { child = 1 }\nnums = [1]')
  assert.deepEqual(result.diagnostics, [])
  assert.deepEqual(result.symbols.map(s => s.name), ['x.*y', 'child', 'nums'])
})

test('long whitespace and escaped quotes preserve completion context', () => {
  const spaces = ' '.repeat(32768)
  assert.equal(suggestions(spaces + 'x', [], true).prefix, 'x')
  assert.equal(suggestions('a:boolean' + spaces + '= ', []).options.length, 2)
  for (const delimiter of ['"', "'", '`']) {
    const open = 'a = ' + delimiter + ('\\' + delimiter).repeat(16384)
    assert.equal(suggestions(open + 'foo:', []), undefined)
    assert.equal(suggestions(open + delimiter + ', b:', []).options.length, types.size)
  }
})

checkReferences(analyze, suggestions)
checkSansa(analyze, suggestions)
checkNodes(analyze, suggestions)
checkDatatypes(analyze, suggestions, hint, false)

test('published path ranges include spaced steps but never consume embedded comments', () => {
  for (const operator of ['~', '~>']) {
    const before = 'items = [1,2]\ngroup = { old = 1 }\ncopy = ' + operator
    for (const target of ['items [1]', '\nitems[0]', 'group . old', 'group. ["old"]']) {
      const result = analyze(before + target + ' // keep')
      assert.deepEqual(result.diagnostics, [])
      assert.equal(result.ranges.get(before.length), before.length + target.length)
    }
    const commented = analyze(before + 'items[ // keep\n0]')
    assert.deepEqual(commented.diagnostics, [])
    assert.equal(commented.ranges.has(before.length), false)
  }
})
