import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { insertBracket, insertCompletionText } from '@codemirror/autocomplete'
import { coreSetup, editorSetup } from '../editor-setup.js'
import { aeonPairs, insertChildren, indentation } from '../indentation.js'

export function checkNodes(analyze, suggestions) {
  function options(before, after) {
    const analysis = structuredClone(analyze(before + after))
    return suggestions(before.split('\n').at(-1), analysis, false, before.length, after)?.options ?? []
  }
  function accept(before, after, label, pairs = true) {
    const pos = before.length
    const option = options(before, after).find(o => o.label === label)
    const view = {
      state: EditorState.create({
        doc: before + after, selection: { anchor: pos }, extensions: pairs ? [editorSetup, aeonPairs, indentation] : [coreSetup, indentation]
      }),
      dispatch(tr) {
        this.state = Array.isArray(tr) ? tr.at(-1).state : this.state.update(tr).state
      }
    }
    if (typeof option.apply === 'function') option.apply(view, option, pos, pos)
    else view.dispatch(insertCompletionText(view.state, option.apply, pos, pos))
    return view.state
  }

  test('node attribute completion includes the node closer even with automatic pairs off', () => {
    for (const after of ['', '>']) {
      const state = accept('<card', after, '@{}', false)
      assert.equal(state.sliceDoc(), '<card@{}>')
      assert.equal(state.selection.main.head, 7)
    }
  })

  test('anonymous container heads offer types and assignment templates', () => {
    const doc = 'a:name = "Bob"\n'
    for (const [left, right] of [
      ['items = [', ']'], ['items = [1, ', ']'], ['items = [\n  ', '\n]'],
      ['items = ("one", ', ')'], ['items = (\n  ', '\n)'],
      ['<page(', ')>'], ['<page:node(\n  ', '\n)>'], ['<page(<child>, ', ')>']
    ]) {
      for (const head of ['', '@{label="a"}', '\\ID\\', '\\ID\\@{}']) {
        const before = doc + left + head + ':'
        const choices = options(before, right)
        assert.ok(choices.some(o => o.label === 'string'), before)
        assert.ok(choices.some(o => o.label === 'name'), before)
        assert.ok(!choices.some(o => o.detail === 'header'), before)
        assert.deepEqual(options(before, ' = "x"' + right).map(o => o.label), ['string', 'name'])
        const result = accept(before + 'string', right, '= ""')
        assert.equal(result.sliceDoc(), before + 'string = ""' + right)
        assert.deepEqual(analyze(result.sliceDoc()).diagnostics, [], before)
      }
    }
  })

  test('node heads retain :node after structural identities or attributes', () => {
    for (const head of ['<tag', '<tag\\ID\\', '<tag@{}', '<tag\\ID\\@{id="a"}']) {
      assert.deepEqual(options(head + ':', '>').map(o => o.label), ['node'])
    }
    assert.deepEqual(options('a\\ID\\:string', '').map(o => o.label), ['= ""'])
    assert.deepEqual(options('items = [\\ID\\', ']').map(o => o.label), [])
  })

  test('node actions preserve or supply the closer and put the caret inside editable pairs', () => {
    for (const after of ['', '>']) {
      for (const label of ['()', '@{}', '>']) {
        const state = accept('<tag', after, label)
        const doc = label === '()' ? '<tag(\n  \n)>' : label === '>' ? '<tag>' : '<tag@{}>'
        assert.equal(state.sliceDoc(), doc)
        assert.deepEqual(analyze(doc).diagnostics, [])
        if (label === '>') assert.equal(state.selection.main.head, doc.length)
        else if (label === '()') assert.equal(state.selection.main.head, state.doc.line(2).to)
        else {
          assert.equal(state.selection.main.head, doc.length - 2)
          const stepped = insertBracket(state, label.at(-1)).state
          assert.equal(stepped.sliceDoc(), doc)
          assert.equal(stepped.selection.main.head, doc.length - 1)
        }
      }
    }
  })

  test('node actions complete missing closers at container and sibling boundaries', () => {
    for (const [before, after] of [['<tag', ''], ['items = [<tag', ']'], ['<page(<tag', ')>'],
      ['items = [<tag', ', 1]'], ['<tag', '\nx = 1']]) {
      for (const label of ['()', '@{}', '>']) {
        let state = accept(before, after, label)
        const doc = before + (label === '()' ? '(\n  \n)' : label === '>' ? '' : label) + '>' + after
        assert.equal(state.sliceDoc(), doc)
        assert.deepEqual(analyze(doc).diagnostics, [])
        if (label === '()') assert.equal(state.selection.main.head, before.length + 4)
        if (label === '@{}') {
          state = insertBracket(state, label.at(-1)).state
          state = insertBracket(state, '>').state
          assert.equal(state.sliceDoc(), doc)
          assert.equal(state.selection.main.head, doc.length - after.length)
        }
      }
    }
    assert.ok(insertBracket(accept('<tag', '()>', '@{}'), '}'))
  })

  test('node attributes rank direct keys for the same tag and filter by prefix', () => {
    const doc = '<page(<card@{color="red", caption="A", title=1}>, ' +
      '<card\\ID\\@{color:string="blue", caption="B"}>, <other@{count=1}>, ' +
      '<card@{color="green", config={ count=1 }, "two words"=2}>)>\n'
    const keys = (head, tail = '}>') => options(doc + head, tail).map(o => o.label)
    assert.deepEqual(keys('<card@{'), ['color', 'caption', 'config', 'title', '"two words"'])
    assert.deepEqual(keys('<card@{c'), ['color', 'caption', 'config'])
    assert.deepEqual(keys('<card@{ca'), ['caption'])
    assert.deepEqual(keys('<card@{C'), [])
    assert.deepEqual(keys('<card@{color=1, c'), ['caption', 'config'])
    assert.deepEqual(keys('<card@{\n  color=1\n  c'), ['caption', 'config'])
    assert.deepEqual(keys('<card@{c', ', color=1}>'), ['caption', 'config'])
    assert.deepEqual(keys('<other@{'), ['count'])
    assert.deepEqual(keys('<new@{'), [])
    assert.deepEqual(keys('<card@{co', ''), ['color', 'config'])
    assert.deepEqual(keys('<card@{co', 'lor=1}>'), ['config'])
    assert.equal(accept(doc + '<card@{ca', '}>', 'caption').sliceDoc(), doc + '<card@{caption}>')
    assert.equal(accept(doc + '<card@{\n  ', '\n  title=1\n}>', 'color').sliceDoc(),
      doc + '<card@{\n  color\n  title=1\n}>')
    assert.equal(accept(doc + '<card@{co', 'lor=1}>', 'config').sliceDoc(), doc + '<card@{config=1}>')
    assert.ok(options(doc + '<card', '>').find(o => o.label === '@{}').continueCompletion)
    for (const head of ['a@{', '<card@{x={', '<card@{x@{', '<card@{x=', '<card@{x="', '// <card@{', '<card@{/*']) {
      assert.ok(!options(doc + head, '}>').some(o => o.type === 'property'), head)
    }
  })

  test('typing ( opens node children with aligned delimiters and leaves ordinary tuples alone', () => {
    function typed(before, after) {
      const pos = before.length
      const view = {
        state: EditorState.create({ doc: before + after, selection: { anchor: pos }, extensions: [editorSetup, aeonPairs, indentation] }),
        dispatch(tr) { this.state = tr.state }
      }
      if (insertChildren(view, pos, pos, '(')) return view.state
    }
    for (const head of ['<card', '<card:node', '<card@{title="hi"}', '<card\\ID\\@{}:node', '<"two words"']) {
      for (const after of ['>', '']) {
        const state = typed('  ' + head, after)
        assert.equal(state.sliceDoc(), '  ' + head + '(\n    \n  )>')
        assert.equal(state.selection.main.head, state.doc.line(2).to)
        assert.deepEqual(analyze(state.sliceDoc()).diagnostics, [])
      }
    }
    const nested = '<page(\n  <card'
    const tail = '>\n)>'
    const picked = accept(nested, tail, '()')
    assert.equal(picked.sliceDoc(), nested + '(\n    \n  )' + tail)
    assert.equal(picked.selection.main.head, picked.doc.line(3).to)
    assert.equal(typed(nested, tail).sliceDoc(), picked.sliceDoc())
    for (const before of ['a = ', 'a:tuple = ', '<card(', '<card@{x=', '<card()', 'a:list<string',
      'a:list <string', '// <card', '/* <card', 'text = "<card', 'text = >`\n<card']) {
      assert.equal(typed(before, '>'), undefined, before)
    }
  })

  test('node menus rank distinct document tags after children and attributes', () => {
    const doc = '<page(<tile>, <tile@{}>, <tile:node()>, <box>)>\n'
    const later = '\n<card>\n<card>'
    const ranked = ['tile', 'card', 'box', 'page']
    const empty = options(doc + '<', '>' + later)
    assert.deepEqual(empty.map(o => o.label), ranked)
    assert.deepEqual(empty.map(o => o.detail), ['tag · 3', 'tag · 2', 'tag · 1', 'tag · 1'])
    assert.deepEqual(options(doc + '<t', '>' + later).map(o => o.label), ['()', '@{}', 'tile', '>'])
    assert.deepEqual(options(doc + '<tile', '>').map(o => o.label), ['()', '@{}', '>'])
    assert.deepEqual(options(doc + '<t', '()>').map(o => o.label), ['@{}'])
    assert.deepEqual(options('<', '>'), [])
  })

  test('typed tag prefixes narrow the ranked list without hiding node actions', () => {
    const doc = '<page(<car>, <cave>, <cave>, <cat>, <card>, <card>, <card>, <cup>, <scarf>, <Cart>)>\n'
    const labels = prefix => options(doc + '<' + prefix, '>').map(o => o.label)
    assert.deepEqual(labels('c'), ['()', '@{}', 'card', 'cave', 'car', 'cat', 'cup', '>'])
    assert.deepEqual(labels('ca'), ['()', '@{}', 'card', 'cave', 'car', 'cat', '>'])
    assert.deepEqual(labels('car'), ['()', '@{}', 'card', '>'])
    assert.deepEqual(labels('cab'), ['()', '@{}', '>'])
    assert.equal(accept(doc + '<ca', '>', 'card').sliceDoc(), doc + '<card>')
  })

  test('reusing a tag preserves the node delimiters and resumes node actions', () => {
    const doc = '<page(<tile>, <"two words">)>\n'
    for (const label of ['tile', '"two words"']) {
      for (const prefix of label === 'tile' ? ['<', '<t'] : ['<']) {
        for (const suffix of ['', '>', ' /* keep */ >']) {
          const state = accept(doc + prefix, suffix, label)
          const head = doc + '<' + label
          assert.equal(state.sliceDoc(), head + (suffix || '>'))
          assert.equal(state.selection.main.head, head.length)
          assert.deepEqual(analyze(state.sliceDoc()).diagnostics, [])
          assert.ok(options(doc + prefix, suffix).find(o => o.label === label).continueCompletion)
          assert.equal(options(head, suffix || '>')[0].label, '()')
        }
      }
    }
  })

  test('tag counts exclude lookalikes in literals, comments, selectors and datatypes', () => {
    const doc = '<real>\n// <comment>\n/* <block> */\na = "<text>"\nb = >`<prose>`\n' +
      'items:list <string> = []\np = $.<selector>\n'
    assert.deepEqual(options(doc + '<', '>').map(o => o.label), ['real'])
    for (const prefix of ['a:list<', 'a:list <', '// <', 'x = "<', 'x = >`\n<', '/* <']) {
      assert.ok(!options(doc + prefix, '>').some(o => o.nodeAction), prefix)
    }
  })

  test('node options respect tag position, existing syntax and literal boundaries', () => {
    for (const before of ['<tag', '<yes', '<"two words"', '<parent(<child']) {
      assert.deepEqual(options(before, '>').map(o => o.label), ['()', '@{}', '>'])
    }
    for (const after of ['()>', ':node>']) {
      assert.deepEqual(options('<tag', after).map(o => o.label), ['@{}'])
      assert.equal(accept('<tag', after, '@{}').sliceDoc(), '<tag@{}' + after)
    }
    for (const [before, after] of [['<tag', '@{}>'], ['<ta', 'g>'], ['a:list<string', '>'],
      ['a:Name<list <string', '>> = 2'], ['a:Name<yes<string', '>> = 2'],
      ['a:list <string', '>'], ['// <tag', ''], ['/* <tag', ' */'], ['a = "<tag', '"'],
      ['a = >`\n<tag', '\n`'], ['p = $.<"tag"', '>']]) {
      assert.ok(!options(before, after).some(o => o.nodeAction), before)
    }
    const closed = accept('<tag', ' /* keep */ >', '>')
    assert.equal(closed.sliceDoc(), '<tag /* keep */ >')
    assert.equal(closed.selection.main.head, closed.doc.length)
  })
}
