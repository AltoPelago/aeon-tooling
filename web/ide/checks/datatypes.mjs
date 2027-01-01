import test from 'node:test'
import assert from 'node:assert/strict'

export function checkDatatypes(analyze, suggestions, hint, local) {
  test('offer every reserved datatype in the correct declaration context', () => {
    const names = [
      'n', 'number', 'int', 'int8', 'int16', 'int32', 'int64',
      'uint', 'uint8', 'uint16', 'uint32', 'uint64', 'float', 'float32', 'float64',
      'string', 'prose', 'boolean', 'bool', 'toggle', 'infinity', 'nan',
      'hex', 'date', 'time', 'datetime', 'wtc', 'encoding', 'base64', 'embed', 'inline',
      'radix', 'decimal', 'radix2', 'radix6', 'radix8', 'radix12', 'radix16',
      'sep', 'kadot', 'symbol', 'sansa', 'tuple', 'triple', 'list', 'object',
      'obj', 'envelope', 'o', 'null', 'list<string>', 'list<number>'
    ]
    if (!local) names.push('trimtick')
    const labels = before => suggestions(before, []).options.map(o => o.label)
    assert.deepEqual(labels('name:').sort(), names.sort())
    assert.deepEqual(labels('<scene:n'), ['node'])
    assert.deepEqual(labels('ready:bool = '), ['true', 'false'])
    assert.deepEqual(labels('path:sansa = '), ['$.mission.name', '?.name'])
    assert.deepEqual(labels('when:wtc = '), ['2026-09-24T09:30:00Z&Australia/Sydney', '2026-09-24T09:30:00&local'])
    assert.equal(suggestions('path:sansa = $', []).prefix, '$')
    assert.equal(suggestions('path:sansa = ?', []).prefix, '?')
    assert.deepEqual(labels('name:st').sort(), names)
  })

  test('a node example inside text or a comment preserves the binding hint', () => {
    assert.equal(hint('title:string = "<scene:node>"')[0], 'string')
    assert.equal(hint('title:string = "a" // <scene:node>')[0], 'string')
    assert.equal(hint('  <scene:node>')[0], 'node')
  })

  test('every datatype template, hint and suggested value compiles', () => {
    const templates = suggestions('', [], true).options
    const annotations = suggestions('value:', []).options
    assert.deepEqual(templates.map(t => t.label), [...annotations.map(t => t.label), 'node'])
    for (const { label, apply } of templates) {
      assert.deepEqual(analyze(apply).diagnostics, [], apply)
      const [title, description, example] = hint(apply)
      assert.equal(title.toLowerCase(), label)
      assert.ok(description)
      assert.deepEqual(analyze(example).diagnostics, [], example)
      if (label === 'node') continue
      const start = 'value:' + label + ' = '
      for (const option of suggestions(start, []).options) {
        const source = start + option.label
        assert.deepEqual(analyze(source).diagnostics, [], source)
      }
    }
  })
}
