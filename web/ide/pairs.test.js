import { insertSpacedBinding, suggestions } from './hints.js'
import { analyze } from './analysis.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { insertBracket, deleteBracketPair } from '@codemirror/autocomplete'
import { editorSetup } from './editor-setup.js'
import { aeonPairs, indentation, insertComment, insertValueBlock, literalPipe } from './indentation.js'

function editor(doc = '', selection = { anchor: doc.length }) {
  return EditorState.create({ doc, selection, extensions: [editorSetup, aeonPairs, indentation] })
}

function type(state, text) {
  for (const ch of text) {
    state = (insertBracket(state, ch) ?? state.update(state.replaceSelection(ch))).state
  }
  return state
}

test('comment openers expand to aligned blocks and reuse an existing closer', () => {
  for (const [open, close] of [
    ['/*', '*/'], ['/#', '#/'], ['/@', '@/'], ['/?', '?/'],
    ['/[', ']/'], ['/{', '}/'], ['/(', ')/']
  ]) {
    for (const indent of ['', '  ']) {
      for (const suffix of ['', close]) {
        const pos = indent.length + 1
        const view = {
          state: editor(indent + '/' + suffix + '\nx = 1', { anchor: pos }),
          dispatch(tr) { this.state = tr.state }
        }
        assert.ok(insertComment(view, pos, pos, open[1]))
        const done = type(view.state, 'note')
        assert.equal(done.sliceDoc(), indent + open + '\n' + indent + '  note\n' + indent + close + '\nx = 1')
        assert.deepEqual(analyze(done.sliceDoc()).diagnostics, [])
      }
    }
  }
})

test('slash wraps selected text and preserves selection direction and surrounding text', () => {
  for (const text of ['word', 'two\nlines']) {
    const from = 4, to = from + text.length
    for (const selection of [{ anchor: from, head: to }, { anchor: to, head: from }]) {
      const view = {
        state: editor('a = ' + text + ' 1', selection),
        dispatch(tr) { this.state = tr.state }
      }
      assert.ok(insertComment(view, from, to, '/'))
      assert.equal(view.state.sliceDoc(), 'a = /* ' + text + ' */ 1')
      assert.equal(view.state.selection.main.anchor, selection.anchor + 3)
      assert.equal(view.state.selection.main.head, selection.head + 3)
    }
  }
})

test('comment expansion skips quoted text, existing comments and ordinary slash input', () => {
  for (const doc of ['a = "x/', 'a = >`\n/', '//', '// x /', '/* /', '/[ /', '/{ /', 'a = ']) {
    for (const ch of ['*', '#', '@', '?', '[', '{', '(', '/'])
      assert.equal(insertComment({ state: editor(doc) }, doc.length, doc.length, ch), false)
  }
})

test('auto-close AEON delimiters and step over their partners', () => {
  for (const [open, close] of ['{}', '[]', '()', '<>', '""', "''", '``', '||']) {
    const paired = type(editor(), open)
    assert.equal(paired.sliceDoc(), open + close)
    assert.equal(paired.selection.main.head, 1)
    const done = type(paired, close)
    assert.equal(done.sliceDoc(), open + close)
    assert.equal(done.selection.main.head, 2)
    assert.ok(deleteBracketPair({ state: paired, dispatch: tr => assert.equal(tr.newDoc.length, 0) }))
  }
})

test('nested nodes, type arguments, prose and pointers keep their delimiters', () => {
  for (const source of ['<scene (<entity>)>', 'ids:list<string> = ["a"]', 'brief:prose = >`Hi`', 'ptr = ~>mission']) {
    assert.equal(type(editor(), source).sliceDoc(), source)
  }
  assert.equal(type(editor(), '<node').sliceDoc(), '<node>')
  assert.equal(type(editor('brief:prose = >'), '`').sliceDoc(), 'brief:prose = >``')
})

test('wrap selected text without replacing it', () => {
  const state = type(editor('scene', { anchor: 0, head: 5 }), '<')
  assert.equal(state.sliceDoc(), '<scene>')
  assert.equal(state.sliceDoc(state.selection.main.from, state.selection.main.to), 'scene')
})

test('pipes wrap a selection and complete symbols without a duplicate closer', () => {
  const wrapped = type(editor('ready', { anchor: 0, head: 5 }), '|')
  assert.equal(wrapped.sliceDoc(), '|ready|')
  const symbol = type(editor(), 'state:symbol = |ready|')
  assert.equal(symbol.sliceDoc(), 'state:symbol = |ready|')
  assert.equal(symbol.selection.main.head, symbol.doc.length)
})

test('pipes stay literal in text and comments but pair in symbol values', () => {
  for (const doc of ['title = "a ', 'body = `a ', '// note ', '/* note ',
    'x = $.["a ', 'x = $.<"', 'x = $.("', 'x = ?.["']) {
    const view = { state: editor(doc), dispatch(tr) { this.state = tr.state } }
    assert.equal(literalPipe(view, doc.length, doc.length, '|'), true)
    assert.equal(view.state.sliceDoc(), doc + '|')
  }
  const state = editor('tag:symbol = ')
  assert.equal(literalPipe({ state }, state.doc.length, state.doc.length, '|'), false)
})

test('typing binding delimiters after spaces accepts the same actions with or without analysis', () => {
  for (const [before, text, expected, inside] of [
    ['a ', ':', 'a:', 0],
    ['a ', '@', 'a@{}', 1],
    ['a ', '\\', 'a\\\\', 1],
    ['  "my key"  ', ':', '  "my key":', 0],
    ['outer = {\n  key\t', '@', 'outer = {\n  key@{}', 1],
    ['a\\id\\ ', '@', 'a\\id\\@{}', 1],
    ['a\\id\\@{x = 1} ', ':', 'a\\id\\@{x = 1}:', 0]
  ]) {
    for (const heads of [undefined, analyze(before).bindingHeads]) {
      const view = {
        state: editor(before),
        dispatch(tr) { this.state = Array.isArray(tr) ? tr.at(-1).state : this.state.update(tr).state }
      }
      assert.ok(insertSpacedBinding(view, before.length, before.length, text, heads), before)
      assert.equal(view.state.sliceDoc(), expected)
      assert.equal(view.state.selection.main.head, expected.length - inside)
      if (text === '@') assert.equal(type(view.state, '}').sliceDoc(), expected)
    }
  }
})

test('spaced delimiters leave literal text, indentation and unavailable actions alone', () => {
  for (const before of ['  ', 'a = ', 'a = "hello ', 'x = >`\n  word ', '/* note ', '// title ',
    'x = true ', 'x = ~name ', 'a:string ', '<tag ', 'a\n  ']) {
    for (const text of [':', '@', '\\'])
      assert.equal(insertSpacedBinding({ state: editor(before) }, before.length, before.length, text), false, before)
  }
  for (const [before, text] of [['a\\id\\ ', '\\'], ['a@{} ', '@'], ['a@{} ', '\\']])
    assert.equal(insertSpacedBinding({ state: editor(before) }, before.length, before.length, text), false)
})

test('inline starters after = leave the cursor inside an overtypable pair', () => {
  for (const doc of ['a=', 'a= ', 'a =', 'a = ']) {
    const { options } = suggestions(doc, analyze(doc), false, doc.length)
    assert.deepEqual(options.slice(0, -2).map(o => o.label), ['""', '[]', '{}', '>``', '()', '||', 'true', 'false'])
    for (const label of ['""', '[]', '()', '||']) {
      const option = options.find(o => o.label === label)
      const view = {
        state: editor(doc),
        dispatch(tr) { this.state = (Array.isArray(tr) ? tr.at(-1) : tr).state }
      }
      option.apply(view, option, doc.length, doc.length)
      const expected = 'a = ' + option.label
      assert.equal(view.state.sliceDoc(), expected)
      assert.equal(view.state.selection.main.head, expected.length - 1)
      assert.equal(type(view.state, expected.at(-1)).sliceDoc(), expected)
      const content = label === '||' ? 'ready' : '1'
      const done = type(view.state, content + label[1])
      assert.equal(done.sliceDoc(), 'a = ' + label[0] + content + label[1])
      assert.equal(done.selection.main.head, done.doc.length)
      assert.deepEqual(analyze(done.sliceDoc()).diagnostics, [])
    }
  }
})

test('typed pairs add a missing space only after an assignment', () => {
  for (const pair of ['""', "''", '``', '[]', '()', '||']) {
    const view = { state: editor('a ='), dispatch(tr) { this.state = tr.at(-1).state } }
    assert.equal(insertValueBlock(view, 3, 3, pair[0]), true)
    assert.equal(view.state.sliceDoc(), 'a = ' + pair)
    assert.equal(view.state.selection.main.head, 5)
    assert.equal(type(view.state, pair[1]).sliceDoc(), 'a = ' + pair)
    for (const doc of ['', 'a = ', '// a =', 'a = "x=', 'a = >`\n  x=']) {
      assert.equal(insertValueBlock({ state: editor(doc) }, doc.length, doc.length, pair[0]), false)
    }
  }
})

test('compact assignments preserve existing gaps and replace only the value prefix', () => {
  for (const [doc, label, expected] of [
    ['a:bool=tr', 'true', 'a:bool = true'],
    ['a=  ', 'false', 'a =  false'],
    ['a:string=\t', '""', 'a:string =\t""'],
    ['a:null=!', '!""', 'a:null = !""']
  ]) {
    const { prefix, options } = suggestions(doc, analyze(doc), false, doc.length)
    const option = options.find(item => item.label === label)
    const view = {
      state: editor(doc),
      dispatch(tr) { this.state = Array.isArray(tr) ? tr.at(-1).state : this.state.update(tr).state }
    }
    option.apply(view, option, doc.length - prefix.length, doc.length)
    assert.equal(view.state.sliceDoc(), expected)
  }
})

test('literal completions separate values without changing existing whitespace', () => {
  for (const gap of ['', ' ', '  ', '\t']) {
    for (const key of ['a', 'a:bool', 'a:date', 'a:datetime']) {
      const before = key + ' =' + gap
      for (const option of suggestions(before, analyze(before), false, before.length).options) {
        if (option.type === 'constant') assert.equal(option.apply, (gap ? '' : ' ') + option.label)
      }
    }
  }
  const before = 'a:bool =tr'
  const result = suggestions(before, analyze(before), false, before.length)
  assert.equal(result.prefix, 'tr')
  assert.equal(result.options[0].apply, ' true')
})

test('choosing {} after = opens an indented object with an aligned closer', () => {
  for (const before of ['a =', 'a = ', 'outer = {\n  a = ']) {
    const nested = before.includes('\n')
    const base = nested ? '  ' : ''
    const tail = nested ? '\n}' : ''
    const doc = before + tail
    const pos = before.length
    const view = {
      state: editor(doc, { anchor: pos }),
      dispatch(tr) { this.state = tr.state }
    }
    const { options } = suggestions(view.state.doc.lineAt(pos).text, analyze(doc), false, pos)
    const object = options.find(o => o.label === '{}')
    object.apply(view, object, pos, pos)
    const done = type(view.state, 'b = 1')
    assert.equal(done.sliceDoc(), before.replace(/ *= *$/, ' = ') + '{\n' + base + '  b = 1\n' + base + '}' + tail)
    assert.deepEqual(analyze(done.sliceDoc()).diagnostics, [])
  }
})

test('typing { after = opens an indented object and keeps the closing brace aligned', () => {
  for (const before of ['a = ', 'a=', 'a:object = ', 'outer = {\n  a = ']) {
    const pos = before.length
    const nested = before.includes('\n')
    const tail = nested ? '\n}' : ''
    const base = nested ? '  ' : ''
    const view = {
      state: editor(before + tail, { anchor: pos }),
      dispatch(tr) { this.state = tr.state }
    }
    assert.equal(insertValueBlock(view, pos, pos, '{'), true)
    const done = type(view.state, 'b = 1')
    assert.equal(done.sliceDoc(), before.replace(/ *= *$/, ' = ') + '{\n' + base + '  b = 1\n' + base + '}' + tail)
    assert.deepEqual(analyze(done.sliceDoc()).diagnostics, [])
  }
})

test('object expansion skips comments, text, metadata and other delimiters', () => {
  for (const doc of ['// a = ', '/* a = ', 'a = "x = ', 'a = >`\n  x = ', 'a@', 'a = [']) {
    assert.equal(insertValueBlock({ state: editor(doc) }, doc.length, doc.length, '{'), false)
  }
  assert.equal(insertValueBlock({ state: editor('a = ') }, 4, 4, '['), false)
  assert.equal(insertValueBlock({ state: editor('a = 1', { anchor: 4 }) }, 4, 4, '{'), false)
})

test('choosing prose after = matches typing > with or without a trailing space', () => {
  for (const doc of ['a=', 'a= ', 'a =', 'a = ', 'a:prose = ', 'obj = {\n  a = ']) {
    const pos = doc.length
    const tail = doc.includes('\n') ? '\n}' : ''
    const state = editor(doc + tail, { anchor: pos })
    const typed = { state, dispatch(tr) { this.state = tr.state } }
    assert.equal(insertValueBlock(typed, pos, pos, '>'), true)
    const line = state.doc.lineAt(pos)
    const { options } = suggestions(line.text, analyze(doc + tail), false, pos)
    const prose = options.find(option => option.detail === 'prose')
    const picked = { state, dispatch(tr) { this.state = tr.state } }
    prose.apply(picked, prose, pos, pos)
    assert.equal(picked.state.sliceDoc(), typed.state.sliceDoc())
    assert.ok(picked.state.selection.eq(typed.state.selection))
  }
})

test('typing > after an assignment opens an indented prose block immediately', () => {
  for (const doc of ['a = ', 'a=', 'a:prose = ', 'obj = {\n  a = ']) {
    const nested = doc.includes('\n')
    const base = nested ? '  ' : ''
    const tail = nested ? '\n}' : ''
    const view = {
      state: editor(doc + tail, { anchor: doc.length }),
      dispatch(tr) { this.state = tr.state }
    }
    assert.equal(insertValueBlock(view, doc.length, doc.length, '>'), true)
    const done = type(view.state, 'Hello')
    assert.equal(done.sliceDoc(), doc.replace(/ *= *$/, ' = ') + '>`\n' + base + '  Hello\n' + base + '`' + tail)
    assert.deepEqual(analyze(done.sliceDoc()).diagnostics, [])
    assert.equal(suggestions(doc + '>', []), undefined)
  }
})

test('> stays literal outside empty assignments', () => {
  for (const doc of ['// a = ', '/* a = ', 'a = "x = ', 'a = >`\n  x = ', 'a = ~', '<scene', 'a:list<string']) {
    assert.equal(insertValueBlock({ state: editor(doc) }, doc.length, doc.length, '>'), false)
  }
  assert.equal(insertValueBlock({ state: editor('a = `text`', { anchor: 4 }) }, 4, 4, '>'), false)
})

for (const [name, content, expected] of [
  ['prose', 'Hello', '>`\n    Hello\n  `'],
  ['object', 'b = 1', '{\n    b = 1\n  }']
]) test('the ' + name + ' assignment shortcut preserves indentation and spacing', () => {
  for (const key of ['  a:' + name, '  a:' + name + ' ']) {
    const before = 'obj = {\n' + key
    const doc = before + '\n}'
    const pos = before.length
    const { options } = suggestions(key, analyze(doc), false, pos)
    const view = {
      state: editor(doc, { anchor: pos }),
      dispatch(tr) { this.state = tr.state }
    }
    options[0].apply(view, options[0], pos, pos)
    const done = type(view.state, content)
    assert.equal(done.sliceDoc(), 'obj = {\n  a:' + name + ' = ' + expected + '\n}')
    assert.deepEqual(analyze(done.sliceDoc()).diagnostics, [])
  }
})
