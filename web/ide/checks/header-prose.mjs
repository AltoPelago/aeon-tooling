import { EditorState } from '@codemirror/state'
import { insertCompletionText } from '@codemirror/autocomplete'
import { checkSansa } from './sansa.mjs'
import { checkNodes } from './nodes.mjs'
import { checkDatatypes } from './datatypes.mjs'
import { checkReferences } from './references.mjs'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { documentExample } from '../example.js'

// Exercise the same local package aliases and grammar selection as the IDE.
const server = await createServer({
  mode: 'header-prose',
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true }
})
after(() => server.close())
const { analyze } = await server.ssrLoadModule('/analysis.js')
const { hint, suggestions } = await server.ssrLoadModule('/hints.js')

test('expanded header and multiline prose appear in the outline and hints', () => {
  const { symbols, diagnostics, marks } = analyze(documentExample)
  assert.deepEqual(diagnostics, [])
  const [profile, brief] = symbols
  assert.equal(profile.name, ':profile')
  assert.equal(hint('  profile =', profile)[0], 'Document header')
  assert.equal(brief.type, 'prose')
  assert.equal(hint('  Map the lunar surface.', brief)[0], 'Prose')
  const strings = marks.filter(m => m[2] === 'tok-string').map(([a,b]) => documentExample.slice(a,b))
  assert.ok(strings.includes('  Map the lunar surface.'))
  const source = documentExample + 'x = ~'
  const { options } = suggestions('x = ~', analyze(source), false, source.length)
  assert.ok(!options.some(o => o.label.includes('profile')))
})

test('header placement, strict mode and prose diagnostics use the new grammar', () => {
  for (const [source, code] of [
    ['x = 1\n:mode = |strict|', 'SYNTAX_ERROR'],
    [':mode = |strict|\nx = 1', 'UNTYPED_VALUE_IN_STRICT_MODE'],
    ['brief:prose = >`oops', 'UNTERMINATED_STRING']
  ]) assert.equal(analyze(source).diagnostics[0].source, code)
  const source = ':profile = "🌐"\nbrief:prose = "bad"'
  const [error] = analyze(source).diagnostics
  assert.equal(error.source, 'DATATYPE_LITERAL_MISMATCH')
  assert.equal(source.slice(error.from, error.to), '"bad"')
  assert.deepEqual(analyze(source.replace('"bad"', '>`good`')).diagnostics, [])
})

test('header and prose completions produce compilable documents', () => {
  const { options } = suggestions(':', [])
  assert.deepEqual(options.map(o => o.label), ['aeon', 'profile', 'mode', 'version'])
  for (const option of options.filter(o => !o.continueCompletion)) assert.deepEqual(analyze(':' + option.apply).diagnostics, [])
  assert.ok(suggestions('x:', []).options.some(o => o.label === 'prose'))
  for (const before of ['x:prose = ', 'x = >']) {
    const { prefix, options } = suggestions(before, [])
    assert.deepEqual(analyze(before.slice(0, before.length - prefix.length) + options[0].label).diagnostics, [])
  }
})

test('version header inserts ^1.0 and preserves an existing assignment', () => {
  const version = after => suggestions(':ver', [], false, 4, after).options.find(o => o.label === 'version')
  assert.equal(version('').apply, 'version = ^1.0')
  assert.equal(version(' = ^1.1').apply, 'version')
  for (const prefix of ['', '^', '^1.']) {
    const result = suggestions(':version = ' + prefix, [])
    assert.equal(result.prefix, prefix)
    assert.deepEqual(result.options.map(o => o.label), ['^1.0'])
  }
  assert.equal(hint(':version')[2], ':version = ^1.0')
  assert.deepEqual(analyze(':version = ^1.0\n:mode = |strict|\nx:string = "hi"').diagnostics, [])
})

test('mode header opens a second menu and each choice produces a valid header', () => {
  const option = suggestions(':mo', []).options.find(o => o.label === 'mode')
  assert.equal(option.apply, 'mode = ')
  assert.ok(option.continueCompletion)
  assert.equal(suggestions(':mo', [], false, 3, ' = |custom|').options.find(o => o.label === 'mode').apply, 'mode')
  for (const before of [':' + option.apply, ':mode=', '  :mode = st', ':mode = |tr']) {
    const { prefix, options } = suggestions(before, [])
    assert.deepEqual(options.map(o => o.label), ['|transport|', '|custom|', '|strict|'])
    for (const choice of options) {
      const source = before.slice(0, before.length - prefix.length) + choice.apply
      assert.deepEqual(analyze(source).diagnostics, [], source)
    }
  }
  assert.equal(suggestions(':mode = |strict|', []), undefined)
  assert.equal(suggestions('mode = ', []).options[0].label, 'true')
})

test('partial reference suggestions never mask a compiler failure', () => {
  const source = ':profile = "core"\nx = 1\ny = ~'
  const result = analyze(source)
  assert.ok(result.diagnostics.length)
  assert.deepEqual(result.symbols, [])
  assert.deepEqual(suggestions('y = ~', result, false, source.length).options.map(o => o.label), ['x'])
})

test('references recover after an empty result, including with a trailing newline', () => {
  const start = 'x = 1\ncopy = '
  assert.deepEqual(analyze(start).references, [])
  for (const suffix of ['~', '~\n', '~>x\n']) {
    const result = analyze(start + suffix)
    assert.ok(result.references.some(s => s.path === 'x'))
  }
  assert.deepEqual(analyze('"x.*y" = {child = 1}').symbols.map(s => s.name), ['x.*y', 'child'])
})

checkReferences(analyze, suggestions)
checkSansa(analyze, suggestions)
checkNodes(analyze, suggestions)
checkDatatypes(analyze, suggestions, hint, true)

test('multiline prose cannot trigger a reference menu even with an invalid outline', () => {
  const before = 'a = 1\nbrief = >`\n  example = ~>'
  const result = analyze(before + '\n`\ncopy = ~')
  assert.ok(result.diagnostics.length)
  assert.equal(suggestions('  example = ~>', result, false, before.length), undefined)
})

test('header completion replaces only the edited token across comments and lines', () => {
  function accept(before, after, label) {
    const doc = before + after
    const result = suggestions(before, analyze(doc), true, before.length, after.split('\n')[0])
    if (!result) return
    const option = result.options.find(o => o.label === label)
    const view = {
      state: EditorState.create({ doc }),
      dispatch(spec) { this.state = this.state.update(spec).state }
    }
    const from = before.length - result.prefix.length
    if (typeof option.apply === 'function') option.apply(view, option, from, before.length)
    else view.dispatch(insertCompletionText(view.state, option.apply ?? label, from, before.length))
    return view.state.sliceDoc()
  }
  assert.equal(accept(':mode = |st', 'rict|', '|strict|'), ':mode = |strict|')
  assert.equal(accept(':mode = ', '|strict|', '|custom|'), ':mode = |custom|')
  assert.equal(accept(':mode = |', '|', '|strict|'), ':mode = |strict|')
  assert.equal(accept(':ver', 'sion /* hi */ = ^1.0', 'version'), ':version /* hi */ = ^1.0')
  assert.equal(accept(':version', '\n= ^1.0', 'version'), ':version\n= ^1.0')
  assert.equal(accept(':version = ', '\n^1.0', '^1.0'), undefined)
})

test('header shorthand is limited to the initial header area', () => {
  function choices(before, after = '') {
    const result = suggestions(before.split('\n').at(-1), analyze(before + after), false, before.length, after)
    return result?.options.map(o => o.label) ?? []
  }
  for (const prefix of ['', '// title\n', ':mode = |custom|\n', ':profile =\n  "core"\n',
    ':profile\n = "core"\n', ':profile /* keep */\n = "core"\n']) {
    assert.ok(choices(prefix + ':', '\nx = 1').includes('version'), prefix)
  }
  for (const prefix of ['x = 1\n', '<page>\n', ':mode = |custom|\nx = []\n',
    ':aeon = { profile = "core" }\n', 'obj = {\n  ', 'x = >`\n  ', '/*\n  ']) {
    assert.deepEqual(choices(prefix + ':'), [], prefix)
  }
  const before = 'items = [\n  :string'
  const index = analyze(before + ']').valueTypes
  assert.equal(hint('  :string', null, index, before.indexOf('  '))[0], 'string')
})
