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
  const { symbols, diagnostics } = analyze(source)
  assert.equal(diagnostics[0].from, source.length)
  assert.equal(diagnostics[0].to, source.length)
  const result = suggestions('x = ~>a.', symbols)
  assert.equal(result.prefix, 'a.')
  assert.deepEqual(result.options.map(o => o.label), ['a','a.b'])
})

test('every suggested binding and hint example compiles', () => {
  for (const { label, apply } of suggestions('', [], true).options) {
    assert.deepEqual(analyze(apply).diagnostics, [], label)
    assert.equal(hint(apply)[0], label)
    assert.deepEqual(analyze(hint(apply)[2]).diagnostics, [], label)
  }
  assert.equal(suggestions('name:st', []).options.length, types.size)
  assert.deepEqual(suggestions('active:boolean = ', []).options.map(o => o.label), ['true','false'])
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
