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
