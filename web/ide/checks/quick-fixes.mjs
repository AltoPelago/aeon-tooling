import test from 'node:test'
import assert from 'node:assert/strict'

export function checkQuickFixes(analyze, verifiedFixes) {
  function results(doc, index = 0) {
    const analysis = analyze(doc)
    assert.ok(analysis.diagnostics[index], doc)
    return verifiedFixes(doc, analysis, index).map(({ from, to, insert }) =>
      doc.slice(0, from) + insert + doc.slice(to))
  }

  test('offer type and scalar corrections without changing neighbouring text', () => {
    assert.deepEqual(results('n:int32 = "42" // keep'), ['n:int32 = 42 // keep', 'n:string = "42" // keep'])
    assert.deepEqual(results('a:int32 = "bad"'), ['a:string = "bad"'])
    assert.deepEqual(results('a:boolean = yes'), ['a:boolean = true', 'a:toggle = yes'])
    assert.deepEqual(results('a:string = 42'), ['a:string = "42"', 'a:number = 42'])
    assert.deepEqual(results('a:object = [1,2]'), ['a:list = [1,2]'])
    assert.deepEqual(results('a: = true'), ['a:boolean = true'])
    assert.deepEqual(results('a:date = "2027-01-02"'), ['a:date = 2027-01-02', 'a:string = "2027-01-02"'])
    assert.deepEqual(results('a:number = "1, other = 2"'), ['a:string = "1, other = 2"'])
  })

  test('fixes remove only the requested diagnostic, including before another identical issue', () => {
    const doc = 'a:int = "2"\nb:int = "3"'
    assert.deepEqual(results(doc), ['a:int = 2\nb:int = "3"', 'a:string = "2"\nb:int = "3"'])
    assert.deepEqual(results(doc, 1), ['a:int = "2"\nb:int = 3', 'a:int = "2"\nb:string = "3"'])
  })

  test('repair punctuation and unclosed syntax using lexer boundaries', () => {
    for (const [doc, fixed] of [
      ['a = 1; b = 2', 'a = 1, b = 2'], ['a = 1;', 'a = 1'],
      ['a "abc"', 'a = "abc"'], ['x == 1', 'x = 1'], ['x = [1 2]', 'x = [1, 2]'],
      ['x = {a=1 b=2}', 'x = {a=1, b=2}'], ['x = [1,2}', 'x = [1,2]'],
      ['a = { b = [1,2', 'a = { b = [1,2]}'], ['x = [1 // keep', 'x = [1] // keep'],
      ['a = "hi\nb = 2', 'a = "hi"\nb = 2'], ['x = |abc', 'x = |abc|'],
      ['<card("text")', '<card("text")>'], ['a = >`text', 'a = >`text`']
    ]) assert.deepEqual(results(doc), [fixed], doc)
    for (const pair of ['**', '##', '@@', '??', '{}', '[]', '()']) {
      const doc = 'a = 1\n/' + pair[0] + ' note'
      assert.deepEqual(results(doc), [doc + pair[1] + '/'])
    }
  })

  test('fix bare text or literal case and only suggest nearby earlier reference targets', () => {
    assert.deepEqual(results('a = False'), ['a = false', 'a = "False"'])
    assert.deepEqual(results('a = Aurora'), ['a = "Aurora"'])
    const prefix = 'mission = { name = "🌍" }\nx = ~>'
    assert.deepEqual(results(prefix + 'mission.nmae // keep'), [prefix + 'mission.name // keep'])
    assert.deepEqual(results('x = ~nmae\nname = 1'), [])
    assert.deepEqual(results('name = 1\nx = ~unknown'), [])
    assert.deepEqual(results('a = 1\na = 2'), [])
    assert.deepEqual(results('a = ~a'), [])
  })
}
