import test from 'node:test'
import { EditorState } from '@codemirror/state'
import { insertBracket } from '@codemirror/autocomplete'
import { editorSetup } from '../editor-setup.js'
import { aeonPairs } from '../indentation.js'
import assert from 'node:assert/strict'

// Symbols and explicit null reasons require content before validation.
function filled(label) {
  if (label === '||') return '|ready|'
  if (label === '!""') return '!"later"'
  return label
}

const objectTypes = ['object', 'obj', 'envelope', 'o']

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
    assert.equal(suggestions('path:sansa = $', []).prefix, '$')
    assert.equal(suggestions('path:sansa = ?', []).prefix, '?')
    assert.deepEqual(labels('name:st').sort(), names)
  })

  test('datetime and WTC assignments use the same current values as untyped bindings', t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-02T08:12:00Z') })
    const labels = doc => suggestions(doc, analyze(doc), false, doc.length).options.map(o => o.label)
    const [datetime, wtc] = labels('a =').slice(-2)
    for (const [type, expected] of [
      ['datetime', [datetime]],
      ['wtc', [wtc, wtc.split('&')[0] + '&local']]
    ]) {
      const key = 'a:' + type
      assert.deepEqual(labels(key), expected.map(value => '= ' + value))
      assert.deepEqual(labels(key + ' ='), expected)
      assert.deepEqual(labels(key + ' = '), expected)
    }
    t.mock.timers.tick(1000)
    assert.deepEqual(labels('a:datetime ='), ['2027-01-02T08:12:01Z'])
    assert.match(labels('a:wtc =')[0], /:01&/)
  })

  test('date and time suggestions follow the local clock across midnight', t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 2, 23, 59, 59).getTime() })
    const labels = doc => suggestions(doc, analyze(doc), false, doc.length).options.map(o => o.label)
    function check(date, time) {
      for (const [type, value] of [['date', date], ['time', time]]) {
        const key = 'a:' + type
        assert.equal(labels(key)[0], '= ' + value)
        assert.deepEqual(labels(key + ' ='), [value])
        assert.deepEqual(labels(key + ' = '), [value])
      }
      assert.equal(labels('a:wtc =')[0].split('&')[0], date + 'T' + time)
    }
    check('2027-01-02', '23:59:59')
    t.mock.timers.tick(1000)
    check('2027-01-03', '00:00:00')
  })

  function choices(before, after) {
    const analysis = structuredClone(analyze(before + after))
    const result = suggestions(before.split('\n').at(-1), analysis, false, before.length, after.split('\n')[0])
    return result.options.map(o => o.label)
  }

  test('inline pair suggestions start empty and let the user type through the closer', () => {
    const cases = [
      ['string', '""'], ['string', "''"], ['string', '``'], ['symbol', '||'],
      ['tuple', '()'], ['triple', '()'], ['tuple<int>', '()'], ['triple<int>', '()'],
      ['null', '!""'], ['null', '!""', '!']
    ]
    if (!local) cases.push(['trimtick', '>``'])
    for (const [name, label, prefix = ''] of cases) {
      for (const gap of ['', ' ']) {
        const start = 'a:' + name + ' =' + gap
        const doc = start + prefix
        const pos = doc.length
        const result = suggestions(doc, analyze(doc), false, pos)
        const option = result.options.find(o => o.label === label)
        assert.ok(option, doc + label)
        if (name === 'string') assert.equal(result.options[0].label, '""')
        const view = {
          state: EditorState.create({ doc, selection: { anchor: pos }, extensions: [editorSetup, aeonPairs] }),
          dispatch(tr) { this.state = (Array.isArray(tr) ? tr.at(-1) : tr).state }
        }
        option.apply(view, option, pos - result.prefix.length, pos)
        const { state } = view
        assert.equal(state.sliceDoc(), start.trimEnd() + ' ' + label)
        assert.equal(state.selection.main.head, state.doc.length - 1)
        const typed = state.update(state.replaceSelection(label === '()' ? '1, 2, 3' : 'test')).state
        const done = insertBracket(typed, label.at(-1)).state
        assert.equal(done.sliceDoc(), typed.sliceDoc())
        assert.equal(done.selection.main.head, done.doc.length)
        assert.deepEqual(analyze(done.sliceDoc()).diagnostics, [], done.sliceDoc())
      }
    }
  })

  test('list assignments insert an inline pair with an overtypable closing bracket', () => {
    const catalog = choices('items:', ' = []')
    assert.deepEqual(catalog, ['list', 'list<string>', 'list<number>'])
    for (const name of [...catalog, 'list<bool>', 'list<object>', 'list<list<int>>',
      'list< string >', 'list[3]', 'list<int>[3]', 'Items']) {
      const prior = name === 'Items' ? 'example:Items = [1]\n' : ''
      for (const suffix of ['', ' ', '=', ' =', ' = ']) {
        const line = '  a:' + name + suffix
        const before = prior + 'outer = {\n' + line
        const doc = before + '\n}'
        const pos = before.length
        const { options } = suggestions(line, analyze(doc), false, pos)
        const assigned = suffix.includes('=')
        const option = options[0]
        assert.equal(option.label, assigned ? '[]' : '= []', line)
        const view = {
          state: EditorState.create({ doc, selection: { anchor: pos }, extensions: [editorSetup, aeonPairs] }),
          dispatch(tr) { this.state = (Array.isArray(tr) ? tr.at(-1) : tr).state }
        }
        option.apply(view, option, pos, pos)
        const prefix = prior + 'outer = {\n  a:' + name + ' = '
        assert.equal(view.state.sliceDoc(), prefix + '[]\n}', line)
        assert.equal(view.state.selection.main.head, prefix.length + 1, line)
        const done = insertBracket(view.state, ']').state
        assert.equal(done.sliceDoc(), view.state.sliceDoc(), line)
        assert.equal(done.selection.main.head, prefix.length + 2, line)
        assert.deepEqual(analyze(done.sliceDoc()).diagnostics, [], line)
      }
    }
  })

  test('object aliases and inferred objects open the same block before and after =', () => {
    assert.deepEqual(choices('a:', ' = {}'), objectTypes)
    for (const name of [...objectTypes, 'Record']) {
      const prior = name === 'Record' ? 'example:Record = {}\n' : ''
      for (const suffix of ['', ' ', '=', ' =', ' = ']) {
        const line = '  a:' + name + suffix
        const before = prior + 'outer = {\n' + line
        const doc = before + '\n}'
        const pos = before.length
        const { options } = suggestions(line, analyze(doc), false, pos)
        const assigned = suffix.includes('=')
        const option = options[0]
        assert.equal(option.label, assigned ? '{}' : '= {}', line)
        const view = {
          state: EditorState.create({ doc, selection: { anchor: pos }, extensions: [editorSetup, aeonPairs] }),
          dispatch(tr) { this.state = tr.state }
        }
        option.apply(view, option, pos, pos)
        const prefix = prior + 'outer = {\n  a:' + name + ' = '
        assert.equal(view.state.sliceDoc(), prefix + '{\n    \n  }\n}', line)
        assert.equal(view.state.selection.main.head, prefix.length + '{\n    '.length, line)
        assert.deepEqual(analyze(view.state.sliceDoc()).diagnostics, [], line)
      }
    }
  })

  test('known values narrow types and reuse only matching custom names in this document', () => {
    const doc = 'a:Title = "one"\nb:Title = "two"\nc:Count = 2\n// d:Fake = "no"\n'
    assert.deepEqual(choices('hello:', ' = "hello"'), ['string'])
    assert.deepEqual(choices(doc + 'hello:', ' = "hello"'), ['string', 'Title'])
    assert.deepEqual(choices(doc + 'hello:Ti', ' = "hello"'), ['string', 'Title'])
    assert.deepEqual(choices('obj = { hello:', ' /*note*/ =\n "ok" }\na:Title = "two"'), ['string', 'Title'])
    assert.deepEqual(choices('hello :', ' = "hello"'), ['string'])
    assert.deepEqual(choices('hello:', ' = true'), ['boolean', 'bool'])
    assert.deepEqual(choices('hello:', ' = on'), ['toggle'])
    assert.deepEqual(choices('hello:', ' = ["hi"]'), ['list', 'list<string>'])
    assert.deepEqual(choices('hello:', ' = [1, 2]'), ['list', 'list<number>'])
    assert.deepEqual(choices('hello:', ' = [1, "two"]'), ['list'])
    assert.deepEqual(choices('hello:', ' = '), choices('hello:', ''))
    if (local) {
      assert.deepEqual(choices(':profile = "core"\nhello:', ' = "hi"'), ['string'])
      assert.deepEqual(choices(':mode = |strict|\n' + doc + 'hello:', ' = "hi"'), ['string'])
    }
  })

  test('literal words and compound custom types work in both menus and assignments', () => {
    for (const name of ['yes', 'no', 'on', 'off', 'true', 'false', 'Name<T>', 'Name<T,U>',
      'Name[1]', 'Name["red"]', 'Name<list<T>>']) {
      const doc = 'a:' + name + ' = "Bob"\n'
      assert.deepEqual(analyze(doc).diagnostics, [], name)
      assert.equal(choices(doc + 'b:', '').at(-1), name)
      assert.deepEqual(choices(doc + 'b:', ' = "Ann"'), ['string', name])
      assert.deepEqual(choices(doc + 'b:' + name, ''), ['= ""'])
      assert.deepEqual(choices(doc + 'b:' + name + ' = ', ''), ['""', "''", '``'])
    }
  })

  test('editing an annotation preserves comments and surrounding whitespace', () => {
    for (const gap of ['', ' /* keep */ ', ' // keep\n  ']) {
      const doc = 'x:' + gap + 'Label = "hi"'
      const { options } = suggestions('x:', analyze(doc), true, 2, gap.split('\n')[0])
      const option = options.find(o => o.label === 'string')
      const view = {
        state: EditorState.create({ doc, selection: { anchor: 2 } }),
        dispatch(spec) { this.state = this.state.update(spec).state }
      }
      option.apply(view, option, 2, 2)
      assert.equal(view.state.sliceDoc(), doc.replace('Label', 'string'))
      assert.equal(view.state.selection.main.head, 2 + gap.length + 'string'.length)
    }
    assert.deepEqual(choices('x:', 'list</* keep */string> = ["hi"]'), [])
  })

  test('custom names follow built-ins and reuse consistent prior assignments', () => {
    const doc = 'a:name = "Bob"\nother:name = "Ann"\nflag:visible = true\n'
    const builtins = choices('b:', '')
    assert.deepEqual(choices(doc + 'b:', ''), [...builtins, 'name', 'visible'])
    assert.deepEqual(choices(doc + 'b:name', ''), ['= ""'])
    assert.deepEqual(choices(doc + 'b:name = ', ''), choices('b:string = ', ''))
    assert.deepEqual(choices(doc + 'b:visible', ''), ['= true', '= false'])
    const index = structuredClone(analyze(doc + 'b:n'))
    const result = suggestions('b:n', index, false, doc.length + 3)
    const name = result.options.find(o => o.label === 'name')
    assert.equal(name.apply, 'ame')
    assert.equal(name.continueCompletion, true)
    assert.equal(hint('b:name', null, index.valueTypes, doc.length)[2], 'value:name = "Aurora"')
    assert.deepEqual(choices('b:', ''), builtins)
    if (local) assert.deepEqual(choices(':mode = |strict|\n' + doc + 'b:', ''), builtins)
  })

  test('later uses cannot introduce names or change inferred assignments', () => {
    const doc = 'a:name = "Bob"\n'
    const later = '\nc:name = 1\nd:future = true'
    assert.deepEqual(choices(doc + 'b:', later), [...choices('b:', ''), 'name'])
    assert.deepEqual(choices(doc + 'b:name', later), ['= ""'])
    const mixed = doc + 'c:name = 1\n'
    assert.deepEqual(choices(mixed + 'b:', ''), [...choices('b:', ''), 'name'])
    assert.ok(!choices(mixed + 'b:name', '').some(label => label.startsWith('=')))
    assert.deepEqual(choices(doc + 'b:name', ' = "kept"'), ['string', 'name'])
  })

  test('the active catalog still offers each type for its own value', () => {
    for (const { label, apply } of suggestions('', [], true).options) {
      if (label === 'node') continue
      const after = apply.slice(apply.indexOf(' = '))
      assert.ok(choices('value:', after).includes(label), label)
    }
  })

  test('assignment suggestions insert the advertised value and leave it editable', () => {
    for (const { label: type } of suggestions('a:', []).options) {
      const doc = 'a:' + type
      const pos = doc.length
      const result = suggestions(doc, analyze(doc), false, pos)
      assert.equal(result.prefix, '', type)
      const assignments = result.options.filter(o => o.label.startsWith('= '))
      assert.ok(assignments.length, type)
      for (const option of assignments) {
        const view = {
          state: EditorState.create({ doc, selection: { anchor: pos }, extensions: [editorSetup, aeonPairs] }),
          dispatch(tr) { this.state = (Array.isArray(tr) ? tr.at(-1) : tr).state }
        }
        option.apply(view, option, pos, pos)
        const { state } = view
        if (type === 'prose' || objectTypes.includes(type)) {
          const [open, close] = type === 'prose' ? ['>`', '`'] : ['{', '}']
          assert.equal(option.label, '= ' + open + close)
          assert.equal(state.sliceDoc(), doc + ' = ' + open + '\n  \n' + close)
          assert.equal(state.selection.main.head, state.doc.line(2).to)
          assert.deepEqual(analyze(state.sliceDoc()).diagnostics, [])
          continue
        }
        assert.equal(state.sliceDoc(), doc + ' ' + option.label, type)
        const { from, to } = state.selection.main
        if (option.continueCompletion) {
          assert.equal(from, state.doc.length)
          assert.equal(to, from)
          const next = suggestions(state.sliceDoc(), [], false, from)
          assert.equal(next.prefix, option.label.slice(2))
          assert.ok(next.options.length)
          for (const choice of next.options) {
            assert.ok(choice.label.startsWith(next.prefix))
            const completed = state.sliceDoc(0, from - next.prefix.length) + filled(choice.label)
            assert.deepEqual(analyze(completed).diagnostics, [], completed)
          }
          continue
        }
        if (from === to) {
          assert.equal(from, state.doc.length - 1, type)
          const done = insertBracket(state, state.sliceDoc(from)).state
          assert.equal(done.sliceDoc(), state.sliceDoc())
          assert.equal(done.selection.main.head, done.doc.length)
        } else {
          assert.equal(state.sliceDoc(from, to), option.label.slice(2), type)
        }
        const source = type === 'symbol' ? state.sliceDoc().replace('||', '|ready|') : state.sliceDoc()
        assert.deepEqual(analyze(source).diagnostics, [], source)
      }
    }
  })

  test('sigil assignments start the literal and offer matching continuations', () => {
    for (const [names, sigils] of [
      ['null', '!'], ['hex', '#'], ['sansa', '$?'], ['sep kadot', '^'],
      ['encoding embed inline base64', '&'],
      ['decimal radix radix2 radix6 radix8 radix12 radix16', '%']
    ]) {
      for (const type of names.split(' ')) {
        const before = 'a:' + type
        const { options } = suggestions(before, analyze(before), false, before.length)
        assert.deepEqual(options.filter(o => o.continueCompletion && o.type === 'snippet').map(o => o.label),
          [...sigils].map(s => '= ' + s), type)
      }
    }
    assert.deepEqual(suggestions('a:null = !', []).options.map(o => o.label),
      ['!none', '!notSet', '!notApplicable', '!tombstone', '!""'])
  })

  test('assignments respect type boundaries, whitespace and existing values', () => {
    function options(before, after = '') {
      return suggestions(before.split('\n').at(-1), analyze(before + after), false, before.length, after)?.options ?? []
    }
    assert.ok(options('a:st').find(o => o.label === 'string').continueCompletion)
    assert.equal(options('a:string')[0].label, '= ""')
    assert.equal(options('a:symbol ')[0].label, '= ||')
    assert.equal(options('a@{}:string')[0].label, '= ""')
    assert.equal(options('obj = { a:string', ' }')[0].label, '= ""')
    assert.equal(options('a:int').find(o => o.label === 'int32').apply, '32')
    for (const [before, after] of [['a:st', ''], ['a:string', ' = "kept"'], ['a:string', '\n= "kept"'],
      ['a:string', ' // note\n= "kept"'], ['// a:string', ''], ['/*\na:string', '\n*/'], ['a = "a:string', '"'],
      ['a:sansa = $.field:string', ''], ['<scene:node', '>'], ['a:symbol = |', '|']]) {
      assert.ok(!options(before, after).some(o => o.label.startsWith('=')), before)
    }
    assert.deepEqual(options('a:symbol = |', '|'), [])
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
        const source = start + filled(option.label)
        assert.deepEqual(analyze(source).diagnostics, [], source)
      }
    }
  })
}

export function checkBindingActions(analyze, suggestions) {
  test('binding menus advance from key to identity to attributes', () => {
    const labels = (before, after = '') => suggestions(before.split('\n').at(-1),
      analyze(before + after), false, before.length, after)?.options.map(option => option.label)
    const all = ['=', ':', '@{}', '\\...\\']
    for (const key of ['title', '"two words"', 'on', 'first = 1, second', 'doc = {\n  title']) {
      assert.deepEqual(labels(key + ' '), all, key)
      for (const gap of ['', ' ']) {
        assert.deepEqual(labels(key + '\\ref\\' + gap), all.slice(0, 3), key)
        for (const id of ['', '\\ref\\'])
          assert.deepEqual(labels(key + id + '@{level = 2}' + gap), ['=', ':'], key)
      }
    }
    assert.deepEqual(labels('doc = { title ', '}'), all)
    assert.deepEqual(labels('a@{\n title = "}"\n} '), ['=', ':'])
    for (const source of ['title', '// title ', '/* title ', 'x = "title ', 'x = >`\n  title ',
      'x = true ', 'x = "text" ', 'x = ~title ', '<tag ', '<tag@{} ', 'x = {} ', 'x = [title '])
      assert.equal(labels(source), undefined, source)
    for (const suffix of ['= true', ':string', '@{}', '\\id\\']) assert.equal(labels('title ', suffix), undefined)
  })
}
