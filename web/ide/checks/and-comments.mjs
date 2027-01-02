import test from 'node:test'
import assert from 'node:assert/strict'
import { previewSites as buildPreviews } from '../and-preview.js'
import { previews, setPreviews } from '../preview-state.js'
import { EditorSelection, EditorState } from '@codemirror/state'
import { indentation } from '../indentation.js'
import { autocompletion, closeCompletion, nextSnippetField } from '@codemirror/autocomplete'
import { EditorView, keymap } from '@codemirror/view'
import { andSuggestions, andShortcuts } from '../and-comments.js'

export function checkAndComments(analyze, parseAnd) {
  function menu(before, after = '', explicit = false, selected = '', reverse = false) {
    const pos = before.length, doc = before + selected + after
    const end = pos + selected.length
    const selection = reverse ? { anchor: end, head: pos } : { anchor: pos, head: end }
    const state = EditorState.create({ doc, selection, extensions: indentation })
    const site = structuredClone(analyze(doc).docComments).find(s => s.from <= pos && pos <= s.to)
    if (!site) return null
    const result = andSuggestions({ state, pos, explicit }, site, parseAnd)
    if (!result) return null
    return {
      labels: result.options.map(o => o.label),
      pick(label) {
        const view = { state, dispatch(tr) { this.state = tr.state } }
        const option = result.options.find(o => o.label === label)
        assert.ok(option, label)
        option.apply(view, option, result.from, result.to)
        return view.state
      }
    }
  }

  test('only AEON documentation comments expose &ND payloads', () => {
    for (const doc of ['// [', '//@ [', '//? [', '/* [', '/@ [', '/? [', '/[ [', 'x = "//# [', 'x = >`\n/# [']) {
      assert.deepEqual(analyze(doc).docComments, [], doc)
    }
    const text = 'x = 1 //# text\n/#\n  more\n#/\ny = 2'
    assert.deepEqual(analyze(text).docComments.map(s => text.slice(s.from, s.to)), [' text', '\n  more\n'])
  })

  if (!parseAnd) return

  function previewSites(doc) {
    return buildPreviews(doc, analyze(doc).docComments, parseAnd)
  }

  test('preview keeps each decoration on its source line and respects literal code', () => {
    const doc = [
      '/#', '  # Title', '', '  - [* bold] and [/ emphasis] with [$ code] and [@ https://example.com | label]',
      '', '  > first', '  > [* second]', '', '  | A | B |', '  | --- | --- |', '  | [* cell] | value |',
      '', '  ```', '  [* raw]', '  ```', '#/'
    ].join('\n')
    const marks = previewSites(doc)[0].preview.map(([from, to, name]) => {
      const text = doc.slice(from, to)
      assert.ok(text && !text.includes('\n'))
      return [name, text]
    })
    const marked = kind => marks.filter(([name]) => name === kind).map(([, text]) => text)
    assert.deepEqual(marked('nd-heading nd-h1'), ['Title'])
    assert.deepEqual(marked('nd-bullet'), ['-'])
    assert.deepEqual(marked('nd-strong'), ['bold', 'second', 'cell'])
    assert.deepEqual(marked('nd-emphasis'), ['emphasis'])
    assert.deepEqual(marked('nd-code'), ['code', '[* raw]'])
    assert.deepEqual(marked('nd-link'), ['label'])
    assert.deepEqual(marked('nd-spacer'), ['[* ', ']'])
    assert.equal(marked('nd-divider').length, 6)
  })

  test('plain preview paragraphs get the same font as formatted lines', () => {
    const doc = '/#\n  Plain text\n  More text\n#/'
    const marks = previewSites(doc)[0].preview
    assert.deepEqual(marks.map(([from, to, name]) => [doc.slice(from, to), name]),
      [['Plain text', 'nd-preview'], ['More text', 'nd-preview']])
  })

  test('ordinary comments, malformed markup and unfinished blocks remain literal', () => {
    for (const doc of ['// [* text]', '//# [* text', '/# [* text #/', '/# [* text]']) {
      assert.deepEqual(previewSites(doc).flatMap(site => site.preview), [])
    }
  })

  function previewEditor(doc) {
    const extensions = [previews, EditorState.allowMultipleSelections.of(true)]
    let state = EditorState.create({ doc, extensions })
    const original = state.doc
    const visible = spec => {
      state = state.update(spec).state
      const words = []
      for (const set of state.facet(EditorView.decorations)) {
        for (const it = set.iter(); it.value; it.next()) {
          if (it.value.spec.class === 'nd-strong') words.push(state.sliceDoc(it.from, it.to))
        }
      }
      return words
    }
    return { visible, original, get state() { return state } }
  }

  test('consecutive //# lines render one table and switch together without touching prefixes', () => {
    const doc = [
      'x = 1', '  //# | Name    | Age |', '  //# | ---     | --- |',
      '  //# | [* Ada] | 36  |', '  //#', '  //# [* end]', '', '//# [* separate]'
    ].join('\n')
    const sites = previewSites(doc)
    assert.equal(sites.length, 2)
    const marks = sites[0].preview
    for (const [from, to] of marks) assert.doesNotMatch(doc.slice(from, to), /\n|\/\/#/)
    const marked = kind => marks.filter(([, , name]) => name === kind).map(([a, b]) => doc.slice(a, b))
    assert.deepEqual(marked('nd-table-head'), ['| Name    | Age |'])
    assert.deepEqual(marked('nd-rule'), ['| ---     | --- |'])
    assert.equal(marked('nd-divider').length, 6)
    assert.deepEqual(marked('nd-spacer'), ['[* ', ']'])
    const editor = previewEditor(doc)
    assert.deepEqual(editor.visible({ effects: setPreviews.of(sites) }), ['Ada', 'end', 'separate'])
    for (let n = 2; n <= 6; n++) {
      const line = editor.state.doc.line(n)
      for (const anchor of [line.from, line.to]) {
        assert.deepEqual(editor.visible({ selection: { anchor } }), ['separate'])
      }
    }
    assert.deepEqual(editor.visible({ selection: { anchor: doc.length } }), ['Ada', 'end'])
    assert.equal(editor.state.doc, editor.original)
  })

  test('a trailing //# can start a fenced example with indented continuation lines', () => {
    const doc = 'x = 1 //# ```\n  //# [* raw]\n  //# ```\n// break\n//# [* text]'
    const sites = previewSites(doc)
    assert.equal(sites.length, 2)
    const code = sites[0].preview.filter(([, , name]) => name === 'nd-code')
    assert.deepEqual(code.map(([a, b]) => doc.slice(a, b)), ['[* raw]'])
    assert.ok(!sites[0].preview.some(([, , name]) => name === 'nd-strong'))
  })

  test('separated //# comments preview independently outside its entire line, including trailing comments and EOF', () => {
    const doc = 'x = 1 //# [* first]\n\n  //# [* second]\ny = 2 //# [* third]'
    const editor = previewEditor(doc)
    const move = anchor => editor.visible({ selection: { anchor } })
    const sites = previewSites(doc)
    for (const site of sites) {
      assert.ok(site.preview.every(([from, to]) => from >= site.from && to <= site.to))
      assert.deepEqual(site.preview.filter(([, , name]) => !name).map(([a, b]) => doc.slice(a, b)), ['[* ', ']'])
    }
    assert.deepEqual(editor.visible({ effects: setPreviews.of(sites) }), ['second', 'third'])
    assert.deepEqual(move(doc.indexOf('first')), ['second', 'third'])
    assert.deepEqual(move(doc.indexOf('\n')), ['second', 'third'])
    assert.deepEqual(move(doc.indexOf('\n') + 2), ['first', 'third'])
    assert.deepEqual(move(doc.length), ['first', 'second'])
    assert.deepEqual(move(2), ['second', 'third'])
    assert.equal(editor.state.doc, editor.original)
  })

  test('each block reveals source on selection without modifying lines or text', () => {
    const doc = 'x = 1\n/# [* first] #/\n/# [* second] #/'
    const editor = previewEditor(doc)
    const { visible } = editor
    const first = doc.indexOf('first'), second = doc.indexOf('second')
    assert.deepEqual(visible({ effects: setPreviews.of(previewSites(doc)) }), ['first', 'second'])
    assert.deepEqual(visible({ selection: { anchor: first } }), ['second'])
    assert.deepEqual(visible({ selection: { anchor: second } }), ['first'])
    assert.deepEqual(visible({ selection: EditorSelection.create([first, second].map(n => EditorSelection.cursor(n))) }), [])
    assert.deepEqual(visible({ selection: { anchor: first, head: second } }), [])
    assert.deepEqual(visible({ selection: { anchor: doc.length } }), ['first', 'second'])
    assert.equal(editor.state.doc, editor.original)
    assert.deepEqual(visible({ changes: { from: first, insert: 'new ' } }), ['second'])
  })

  const inline = ['[* bold]', '[/ emphasis]', '[$ code]', '[@ URL | label]']
  function editor(doc, head, anchor = head) {
    const extensions = [
      andShortcuts((state, from, to) => analyze(state.sliceDoc()).docComments.find(s => s.from <= from && to <= s.to), parseAnd),
      autocompletion({ override: [() => null] })
    ]
    const view = {
      state: EditorState.create({ doc, selection: { anchor, head }, extensions }),
      dispatch(spec) {
        const tr = spec.state ? spec : view.state.update(spec)
        view.state = tr.state
        for (const listener of view.state.facet(EditorView.updateListener)) {
          listener({ state: view.state, docChanged: tr.docChanged, selectionSet: !!tr.selection })
        }
      },
      deleteForward() {
        return view.state.facet(keymap).flat().some(binding => binding.key === 'Delete' && binding.run(view))
      },
      backspace() {
        return view.state.facet(keymap).flat().some(binding => binding.key === 'Backspace' && binding.run(view))
      },
      backTab() {
        return view.state.facet(keymap).flat().some(binding =>
          binding.key === 'Shift-Tab' ? binding.run(view) : binding.key === 'Tab' && binding.shift?.(view))
      },
      tab() {
        return view.state.facet(keymap).flat().some(binding => binding.key === 'Tab' && binding.run(view))
      },
      shiftEnter() {
        return view.state.facet(keymap).flat().some(binding => binding.key === 'Shift-Enter' && binding.run(view))
      },
      enter() {
        return view.state.facet(keymap).flat().some(binding => binding.key === 'Enter' && binding.run(view))
      },
      type(text) {
        const { from, to } = view.state.selection.main
        return view.state.facet(EditorView.inputHandler)[0](view, from, to, text)
      }
    }
    return view
  }

  test('line comment controls respect fenced code and a header after AEON text', () => {
    const doc = ['```', '| a | b |', '|   |   |', '| c | d |', '```'].map(t => '//# ' + t).join('\n')
    const code = editor(doc, doc.indexOf('|   |') + 2)
    assert.equal(code.deleteForward(), false)
    assert.equal(code.tab(), false)
    assert.equal(code.type('|'), false)
    assert.equal(menu('//# ```\n//# ['), null)
    assert.equal(editor('//# ```\n//# - code', 17).enter(), false)
    const table = 'a=1 //# | a | b |\n//# | --- | --- |\n//# | c | d |'
    const view = editor(table, table.length)
    assert.ok(view.type('|'))
    const lines = view.state.sliceDoc().split('\n')
    assert.ok(lines[0].startsWith('a=1 //# '))
    assert.deepEqual(lines.map(line => line.split('|').length), [5, 5, 5])
  })

  test('oversized padding and numbering edits are declined atomically', () => {
    for (const n of [256, 512]) {
      const table = ' '.repeat(n) + '//# | a |\n//# | --- |' + '\n//# | b |'.repeat(n)
      const rows = editor(table, table.indexOf('\n') - 2)
      assert.equal(rows.tab(), false)
      assert.equal(rows.state.sliceDoc(), table)
      const list = '//# ' + '1'.repeat(n) + '. text' + '\n//# 2. item'.repeat(n)
      const numbered = editor(list, list.indexOf('\n'))
      assert.equal(numbered.enter(), false)
      assert.equal(numbered.state.sliceDoc(), list)
    }
  })

  test('the first list insertion counts even without following items', () => {
    for (const n of [65529, 65530]) {
      const list = '//# ' + '1'.repeat(n) + '. a'
      const view = editor(list, list.length)
      assert.equal(view.enter(), n === 65529)
      assert.equal(view.state.doc.length - list.length, n === 65529 ? 65536 : 0)
    }
  })

  test('cell padding preserves long internal spaces', () => {
    const value = 'x' + ' '.repeat(8192) + 'y'
    const doc = '//# | A |\n//# | --- |\n//# | ' + value + ' |'
    const view = editor(doc, 6)
    assert.ok(view.tab())
    assert.ok(view.state.sliceDoc().includes(value))
  })

  test('Delete removes empty data rows and moves down in the same column, or up at the end', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const rows = ['| Name | Qty |', '| --- | --- |', '| Apple | 12 |', '| Pear | 3 |']
      const expected = prefix + ['| Name  | Qty |', '| ---   | --- |', '| Apple | 12  |', '| Pear  | 3   |'].join(join) + end
      for (const [index, value] of [[2, '12'], [3, '3'], [4, '3']]) {
        const input = [...rows]
        input.splice(index, 0, '|  |  |')
        const doc = prefix + input.join(join) + end
        const view = editor(doc, doc.indexOf('|  |  |') + 5)
        assert.ok(view.deleteForward())
        assert.equal(view.state.sliceDoc(), expected)
        assert.equal(view.state.selection.main.head, expected.indexOf(value))
        assert.ok(view.state.selection.main.empty)
      }
    }
  })

  test('Delete preserves populated rows, headers, surrounding code and ordinary comments', () => {
    for (const doc of ['//# | x |  |\n//# | y | value |', '//# |  |  |\n//# | --- | --- |\n//# | x | y |', '// |  |\n// | x |']) {
      const view = editor(doc, doc.indexOf('  |') + 1)
      assert.equal(view.deleteForward(), false)
      assert.equal(view.state.sliceDoc(), doc)
    }
    const doc = 'a = 1\n//# |  |\n//# | x |'
    const view = editor(doc, doc.indexOf('  |') + 1)
    assert.ok(view.deleteForward())
    assert.equal(view.state.sliceDoc(), 'a = 1\n//# | x |')
    assert.equal(view.state.selection.main.head, view.state.sliceDoc().indexOf('x'))
  })

  test('Delete removes any empty column and moves right, falling back left at the end', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const expected = prefix + ['| Fruit | Qty |', '| ---   | --- |', '| A\\|B  | 12  |'].join(join) + end
      for (const column of [0, 1, 2]) {
        const rows = [['Fruit', 'Qty'], ['---', '---'], ['A\\|B', '12']].map((values, i) => {
          values.splice(column, 0, i === 1 ? '---' : '')
          return '| ' + values.join(' | ') + ' |'
        })
        const doc = prefix + rows.join(join) + end
        for (const i of [0, 2]) {
          const view = editor(doc, doc.indexOf(rows[i]) + rows[i].indexOf('|  |') + 2)
          assert.ok(view.deleteForward())
          assert.equal(view.state.sliceDoc(), expected)
          const target = i === 0 ? ['Fruit', 'Qty'] : ['A\\|B', '12']
          assert.equal(view.state.selection.main.head, expected.indexOf(target[Math.min(column, 1)]))
          assert.ok(view.state.selection.main.empty)
        }
      }
    }
  })

  test('Delete prioritizes a fully empty row over a fully empty column', () => {
    const doc = '//# | A |  |\n//# |  |  |\n//# | B |  |'
    const view = editor(doc, doc.indexOf('|  |  |') + 5)
    assert.ok(view.deleteForward())
    assert.equal(view.state.sliceDoc(), '//# | A |  |\n//# | B |  |')
    assert.equal(view.state.selection.main.head, view.state.sliceDoc().lastIndexOf('|') - 1)
  })

  test('Backspace removes an empty row and moves up in the same column', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const rows = ['| Name | Qty |', '| --- | --- |', '| Apple | 12 |', '| Pear | 3 |']
      const aligned = ['| Name  | Qty |', '| ---   | --- |', '| Apple | 12  |', '| Pear  | 3   |']
      for (const [index, value] of [[2, 'Qty'], [3, '12'], [4, '3']]) {
        const input = [...rows]
        input.splice(index, 0, '|  |  |')
        const doc = prefix + input.join(join) + end
        const view = editor(doc, doc.indexOf('|  |  |') + 5)
        assert.ok(view.backspace())
        const expected = prefix + aligned.join(join) + end
        assert.equal(view.state.sliceDoc(), expected)
        assert.equal(view.state.selection.main.head, expected.indexOf(value))
        assert.ok(view.state.selection.main.empty)
      }
    }
  })

  test('empty rows take priority over empty columns and preserve the comment closer', () => {
    const doc = '/#\n  | A |  |\n  | --- | --- |\n  | x |  |\n  |  |  |\n#/'
    const view = editor(doc, doc.lastIndexOf('|') - 1)
    assert.ok(view.backspace())
    assert.equal(view.state.sliceDoc(), '/#\n  | A   |     |\n  | --- | --- |\n  | x   |     |\n#/')
    const one = '//# | x |\n//# |  |'
    const single = editor(one, one.length)
    assert.ok(single.backspace())
    assert.equal(single.state.sliceDoc(), '//# | x |')
    assert.equal(single.state.selection.main.head, one.indexOf('x'))
    const inline = '/#\n  | A |\n  | --- |\n  | x |\n  |  | #/'
    const last = editor(inline, inline.lastIndexOf('|') - 1)
    assert.ok(last.backspace())
    assert.equal(last.state.sliceDoc(), '/#\n  | A   |\n  | --- |\n  | x   |\n  #/')
  })

  test('Backspace removes an empty last column and realigns the remaining cells', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const rows = ['| Name | Q |  |', '| --- | --- | --- |', '| Apple | 1 |     |', '| A\\|B | 34 |   |']
      const reduced = ['| Name  | Q   |', '| ---   | --- |', '| Apple | 1   |', '| A\\|B  | 34  |']
      const doc = prefix + rows.join(join) + end
      const expected = prefix + reduced.join(join) + end
      for (const i of [0, 2, 3]) {
        const head = doc.indexOf(rows[i]) + rows[i].length - 2
        const view = editor(doc, head)
        assert.ok(view.backspace())
        assert.equal(view.state.sliceDoc(), expected)
        assert.equal(view.state.selection.main.head, expected.indexOf(reduced[i]) + 10)
        assert.ok(view.state.selection.main.empty)
      }
    }
  })

  test('Backspace removes the first or middle empty column and keeps the cursor on its row', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const rows = ['|  | Name |  | Q |', '| --- | --- | --- | --- |', '|  | A\\|B |    | 2 |']
      const doc = prefix + rows.join(join) + end
      const view = editor(doc, doc.indexOf('    | 2') + 1)
      assert.ok(view.backspace())
      const middle = prefix + ['|     | Name | Q   |', '| --- | ---  | --- |', '|     | A\\|B | 2   |'].join(join) + end
      assert.equal(view.state.sliceDoc(), middle)
      assert.equal(view.state.selection.main.head, middle.indexOf('A\\|B'))
      assert.ok(view.backTab())
      assert.ok(view.backspace())
      const first = prefix + ['| Name | Q   |', '| ---  | --- |', '| A\\|B | 2   |'].join(join) + end
      assert.equal(view.state.sliceDoc(), first)
      assert.equal(view.state.selection.main.head, first.indexOf('A\\|B'))
    }
  })

  test('Backspace only handles fully empty columns with another column remaining', () => {
    for (const [before, after] of [
      ['//# | A | ', ' |\n//# | B | data |'],
      ['/#\n  | A | Name |\n  | --- | --- |\n  | x | ', ' |\n#/'],
      ['//# | A | x', ' |'], ['//# | ', ' | B |\n//# | name | x |'], ['//# | A | ', ' | B |\n//# | a | value | b |'], ['//# | ', ' |'],
      ['//# | A |  |', ''], ['// | A | ', ' |'], ['/#\n  ```\n  | A | ', ' |\n  ```\n#/']
    ]) {
      const view = editor(before + after, before.length)
      assert.equal(view.backspace(), false, before)
      assert.equal(view.state.sliceDoc(), before + after)
    }
    const doc = '//# | a | b |\n//# | c | d |'
    const view = editor(doc, doc.length)
    assert.ok(view.type('|'))
    assert.ok(view.backspace())
    assert.equal(view.state.sliceDoc(), doc)
  })

  test('a pipe at the opening divider prepends an aligned column and preserves the row margin', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const rows = ['| Name | Q |', '| --- | --- |', '| A\\|B | 12 |']
      const expanded = ['|     | Name | Q   |', '| --- | ---  | --- |', '|     | A\\|B | 12  |']
      const doc = prefix + rows.join(join) + end
      const expected = prefix + expanded.join(join) + end
      for (const [i, row] of rows.entries()) {
        for (const delta of [-1, 0, 1, 2]) {
          const view = editor(doc, doc.indexOf(row) + delta)
          assert.ok(view.type('|'))
          assert.equal(view.state.sliceDoc(), expected)
          assert.equal(view.state.selection.main.head, expected.indexOf(expanded[i === 1 ? 0 : i]) + 2)
          assert.ok(view.backspace())
          assert.equal(view.state.sliceDoc(), prefix + ['| Name | Q   |', '| ---  | --- |', '| A\\|B | 12  |'].join(join) + end)
        }
      }
    }
  })

  test('a pipe on either side of an internal divider inserts an aligned column across the table', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const rows = ['| Name | Q | Cost |', '| --- | --- | --- |', '| A\\|B | 12 | 99 |']
      const expanded = ['| Name | Q   |     | Cost |', '| ---  | --- | --- | ---  |', '| A\\|B | 12  |     | 99   |']
      const doc = prefix + rows.join(join) + end
      const expected = prefix + expanded.join(join) + end
      for (const [i, row] of rows.entries()) {
        const divider = doc.indexOf(row) + row.lastIndexOf('|', row.length - 2)
        for (const distance of [-1, 0, 1, 2]) {
          const view = editor(doc, divider + distance)
          assert.ok(view.type('|'))
          assert.equal(view.state.sliceDoc(), expected)
          const target = expanded[i === 1 ? 0 : i]
          assert.equal(view.state.selection.main.head, expected.indexOf(target) + target.indexOf('|     |') + 2)
          assert.ok(view.state.selection.main.empty)
          assert.ok(view.backspace())
          assert.equal(view.state.sliceDoc(), prefix + ['| Name | Q   | Cost |', '| ---  | --- | ---  |', '| A\\|B | 12  | 99   |'].join(join) + end)
        }
      }
    }
  })

  test('a pipe inside a value or next to an escaped pipe stays literal', () => {
    const doc = '//# | A\\|B | value |'
    for (const pos of [doc.indexOf('\\') + 1, doc.indexOf('B'), doc.indexOf('value') + 2]) {
      assert.equal(editor(doc, pos).type('|'), false)
    }
  })

  test('a trailing pipe extends every row and positions the cursor in the new column', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const rows = ['| Name | Q |', '| --- | --- |', '| Pear | 12 |', '| A\\|B | 3 |']
      const expanded = ['| Name | Q   |     |', '| ---  | --- | --- |', '| Pear | 12  |     |', '| A\\|B | 3   |     |']
      const doc = prefix + rows.join(join) + end
      const expected = prefix + expanded.join(join) + end
      for (const [i, row] of rows.entries()) {
        for (const distance of [0, 1, 2]) {
          const view = editor(doc, doc.indexOf(row) + row.length - distance)
          assert.ok(view.type('|'))
          assert.equal(view.state.sliceDoc(), expected)
          const target = expanded[i === 1 ? 0 : i]
          assert.equal(view.state.selection.main.head, expected.indexOf(target) + target.lastIndexOf('|     |') + 2)
          assert.ok(view.state.selection.main.empty)
        }
      }
    }
  })

  test('pipe expansion supports repeated additions and leaves literal pipes alone', () => {
    const doc = '/#\n  | A | B |\n  | --- | --- |\n  | x | y |\n#/'
    const view = editor(doc, doc.indexOf('y') + 1)
    assert.ok(view.type('|'))
    view.dispatch(view.state.replaceSelection('value'))
    assert.ok(view.type('|'))
    assert.equal(view.state.sliceDoc(), '/#\n  | A   | B   |       |     |\n  | --- | --- | ---   | --- |\n  | x   | y   | value |     |\n#/')
    assert.ok(view.backTab())
    assert.equal(view.state.selection.main.head, view.state.sliceDoc().indexOf('value'))
    assert.equal(editor(doc.replace('x', 'xyz'), doc.indexOf('x') + 1).type('|'), false)
    for (const text of ['// | a | b |', '//# | a ', '//# paragraph |', '/#\n  ```\n  | a | b |', '//# | a | b\\']) {
      assert.equal(editor(text, text.length).type('|'), false, text)
    }
  })

  test('Shift-Tab aligns columns while moving back across rows and the separator', () => {
    for (const [start, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const doc = start + ['| A | B |', '| --- | --- |', '| C | D\\|E |', '| F | G |'].join(join) + end
      const aligned = start + ['| A   | B    |', '| --- | ---  |', '| C   | D\\|E |', '| F   | G    |'].join(join) + end
      const view = editor(doc, doc.indexOf('G') + 1)
      for (const value of ['F', 'D', 'C', 'B', 'A', 'A']) {
        assert.ok(view.backTab())
        assert.equal(view.state.selection.main.head, aligned.indexOf(value))
        assert.ok(view.state.selection.main.empty)
        assert.equal(view.state.sliceDoc(), aligned)
      }
      assert.ok(view.tab())
      assert.equal(view.state.selection.main.head, view.state.sliceDoc().indexOf('B'))
    }
  })

  test('Shift-Tab at the first cell aligns the table without outdenting or adding a row', () => {
    const doc = '  //# | Name | Q |\n  //# | Pineapple | 12 |'
    const view = editor(doc, doc.indexOf('Name'))
    assert.ok(view.backTab())
    assert.equal(view.state.sliceDoc(), '  //# | Name      | Q  |\n  //# | Pineapple | 12 |')
    assert.equal(view.state.selection.main.head, doc.indexOf('Name'))
  })

  test('Shift-Tab navigates newly added rows and leaves other comments alone', () => {
    const doc = '//# | a | b |'
    const view = editor(doc, doc.indexOf('b'))
    assert.ok(view.tab())
    const first = view.state.selection.main.head
    assert.ok(view.tab())
    assert.ok(view.backTab())
    assert.equal(view.state.selection.main.head, first)
    assert.ok(view.backTab())
    assert.equal(view.state.selection.main.head, doc.indexOf('b'))
    assert.equal(view.state.sliceDoc(), doc + '\n//# |   |   |')
    for (const text of ['// | a | b |', '//# - item', '/#\n  ```\n  | a | b |']) {
      assert.equal(editor(text, text.length - 1).backTab(), false)
    }
  })

  test('Tab advances through existing cells and adds a row only at the end of the table', () => {
    const start = '/#\n  | A   | B   |\n  | --- | --- |\n  | x   | y   |'
    const end = '\n#/'
    const view = editor(start + end, start.indexOf('B'))
    for (const value of ['x', 'y']) {
      assert.ok(view.tab())
      assert.equal(view.state.selection.main.head, start.indexOf(value))
      assert.equal(view.state.sliceDoc(), start + end)
    }
    const row = '\n  |     |     |'
    assert.ok(view.tab())
    assert.equal(view.state.sliceDoc(), start + row + end)
    assert.equal(view.state.selection.main.head, start.length + 5)
    assert.ok(view.tab())
    assert.equal(view.state.selection.main.head, start.length + 11)
    assert.ok(view.tab())
    assert.equal(view.state.sliceDoc(), start + row + row + end)
    assert.equal(view.state.selection.main.head, start.length + row.length + 5)
    assert.ok(view.enter())
    assert.equal(view.state.sliceDoc(), start + row + '\n  ' + end)
  })

  test('Tab keeps line comment prefixes and ignores escaped pipes and non-table contexts', () => {
    const doc = '  //# | a\\|b | c | d |'
    const view = editor(doc, doc.indexOf('a'))
    for (const value of ['c', 'd']) {
      assert.ok(view.tab())
      assert.equal(view.state.selection.main.head, doc.indexOf(value))
    }
    assert.ok(view.tab())
    assert.equal(view.state.sliceDoc(), doc + '\n  //# |      |   |   |')
    assert.equal(view.state.selection.main.head, doc.length + '\n  //# | '.length)
    for (const text of ['// | a |', '//# - text', '//# > quote', '/#\n  ```\n  | a |']) {
      assert.equal(editor(text, text.length - 1).tab(), false)
    }
  })

  test('Shift-Enter inserts a fresh row above the current row and keeps the header intact', () => {
    for (const [prefix, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const rows = ['| Name | Qty |', '| --- | --- |', '| Apple | 12 |', '| Pear | 3 |']
      const doc = prefix + rows.join(join) + end
      for (const row of rows) {
        const view = editor(doc, doc.indexOf(row) + row.length - 2)
        assert.ok(view.shiftEnter())
        const aligned = ['| Name  | Qty |', '| ---   | --- |', '| Apple | 12  |', '| Pear  | 3   |']
        const blank = '|       |     |'
        aligned.splice(Math.max(2, rows.indexOf(row)), 0, blank)
        const expected = prefix + aligned.join(join) + end
        assert.equal(view.state.sliceDoc(), expected)
        assert.equal(view.state.selection.main.head, expected.indexOf(blank) + 2)
        assert.ok(view.shiftEnter())
        assert.equal(view.state.sliceDoc(), expected.replace(blank, blank + join + blank))
        assert.equal(view.state.selection.main.head, expected.indexOf(blank) + 2)
      }
    }
  })

  test('Enter adds a full row from any cell and Tab visits each column', () => {
    const start = '/#\n  | A | B | C |\n  | --- | --- | --- |\n  | x | y | z |'
    const end = '\n  | next | row | here |\n#/'
    const view = editor(start + end, start.indexOf('y') + 1)
    assert.ok(view.enter())
    const aligned = '/#\n  | A    | B   | C    |\n  | ---  | --- | ---  |\n  | x    | y   | z    |'
    assert.equal(view.state.sliceDoc(), aligned + '\n  |      |     |      |' + end)
    assert.equal(view.state.selection.main.head, aligned.length + 5)
    for (const value of ['one', 'two', 'three']) {
      view.dispatch(view.state.replaceSelection(value))
      assert.ok(view.tab())
    }
    assert.equal(view.state.sliceDoc(), '/#\n  | A    | B   | C     |\n  | ---  | --- | ---   |\n  | x    | y   | z     |\n  | one  | two | three |\n  | next | row | here  |\n#/')
    assert.equal(view.state.selection.main.head, view.state.sliceDoc().indexOf('next'))
  })

  test('Tab shrinks padded columns and preserves escaped pipes and surrounding comments', () => {
    const doc = '//# title\n//# | Name      | Note |\n//# | --- | --- |\n//# | A | x\\|y  z |\n//# after'
    const view = editor(doc, doc.indexOf('Name'))
    assert.ok(view.tab())
    const expected = '//# title\n//# | Name | Note    |\n//# | ---  | ---     |\n//# | A    | x\\|y  z |\n//# after'
    assert.equal(view.state.sliceDoc(), expected)
    assert.equal(view.state.selection.main.head, expected.indexOf('Note'))
    assert.ok(view.tab())
    assert.equal(view.state.sliceDoc(), expected)
    assert.equal(view.state.selection.main.head, expected.indexOf('A'))
  })

  test('Enter preserves table structure and exits empty rows in doc comments', () => {
    const header = '/#\n  | A   | B   |', rule = '\n  | --- | --- |', row = '\n  |     |     |'
    const table = header + rule
    for (const [before, after, expected, cursor] of [
      [header, rule + row + '\n#/', table + row + '\n#/', table.length + 5],
      [table, '\n#/', table + row + '\n#/', table.length + 5],
      [table + '\n  | x | y |\n  | ', ' |  |\n#/', table + '\n  | x   | y   |\n  \n#/'],
      ['  //# | a | b |', '', '  //# | a | b |\n  //# |   |   |'],
      ['//# |  |  |', '', '//# '],
      ['//# | a\\|b | c |', '', '//# | a\\|b | c |\n//# |      |   |'],
      ['/#\n  | a |\n  | --- |\n  | x |', '\n#/', '/#\n  | a   |\n  | --- |\n  | x   |\n  |     |\n#/']
    ]) {
      const view = editor(before + after, before.length)
      assert.ok(view.enter(), before)
      assert.equal(view.state.sliceDoc(), expected)
      if (cursor) assert.equal(view.state.selection.main.head, cursor)
    }
    for (const doc of ['// | a | b |', '/#\n  ```\n  | a | b |', '//# text | other']) {
      assert.equal(editor(doc, doc.length).enter(), false)
    }
  })

  test('Shift-Enter inserts above bullets and renumbers following items in the same doc list', () => {
    for (const [start, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      for (const [items, expected, cursor] of [
        [['- first', '- second'], ['- first', '- ', '- second'], 'second'],
        [['- first', '- '], ['- first', '- ', '- '], '- '],
        [['8. first', '9. second', '10. third'], ['8. first', '9. ', '10. second', '11. third'], 'second'],
        [['1. one', '2. two', '  continued', '3. three', '', '1. separate'],
          ['1. one', '2. ', '3. two', '  continued', '4. three', '', '1. separate'], '2.']
      ]) {
        const doc = start + items.join(join) + end
        const view = editor(doc, doc.lastIndexOf(cursor) + 1)
        assert.ok(view.shiftEnter())
        assert.equal(view.state.sliceDoc(), start + expected.join(join) + end)
        assert.equal(view.state.selection.main.head, (start + expected.slice(0, 2).join(join)).length)
      }
    }
  })

  test('Shift-Enter preserves trailing line comments and stops renumbering at list boundaries', () => {
    const doc = '  x = 1 //# 1. first\n  //# 2. second\n  //# - bullet\n  //# 1. other'
    const view = editor(doc, doc.indexOf('first') + 2)
    assert.ok(view.shiftEnter())
    assert.equal(view.state.sliceDoc(), '  x = 1 //# 1. \n  //# 2. first\n  //# 3. second\n  //# - bullet\n  //# 1. other')
    assert.equal(view.state.selection.main.head, doc.indexOf('first'))
    for (const text of ['// - item', '//# > quote', '/#\n  ```\n  1. example', 'x = "//# - text"']) {
      assert.equal(editor(text, text.length).shiftEnter(), false)
    }
  })

  test('Enter after item two inserts item three and renumbers the rest of the same list', () => {
    for (const [start, join, end] of [['/#\n  ', '\n  ', '\n#/'], ['  //# ', '\n  //# ', '']]) {
      const before = start + '1. first' + join + '2. second'
      for (const [tail, expected] of [
        [['3. third'], ['4. third']],
        [['3. third', '4. fourth', '', '1. separate'], ['4. third', '5. fourth', '', '1. separate']]
      ]) {
        const view = editor(before + join + tail.join(join) + end, before.length)
        assert.ok(view.enter())
        const inserted = before + join + '3. '
        assert.equal(view.state.sliceDoc(), inserted + join + expected.join(join) + end)
        assert.equal(view.state.selection.main.head, inserted.length)
      }
    }
  })

  test('Enter continues doc lists and removes an empty item without leaving the comment', () => {
    for (const [before, after, expected] of [
      ['//# - one', '', '//# - one\n//# - '],
      ['  //# 9. nine', '', '  //# 9. nine\n  //# 10. '],
      ['  a = 1 //# - text', '', '  a = 1 //# - text\n  //# - '],
      ['/#\n  1. one\n  2. two', '\n#/', '/#\n  1. one\n  2. two\n  3. '],
      ['/#\n  - one', 'two\n#/', '/#\n  - one\n  - '],
      ['//# - ', '', '//# '],
      ['//# 10.   ', '', '//# '],
      ['/#\n  - one\n  - ', '\n#/', '/#\n  - one\n  '],
      ['/#\n  9. nine\n  10. ', '\n#/', '/#\n  9. nine\n  ']
    ]) {
      const view = editor(before + after, before.length)
      assert.ok(view.enter(), before)
      assert.equal(view.state.sliceDoc(), expected + after)
      assert.equal(view.state.selection.main.head, expected.length)
    }
  })

  test('Enter continues quotes and clears an empty quote inside a doc comment', () => {
    for (const [before, after, expected] of [
      ['  //# > first', '', '  //# > first\n  //# > '],
      ['//# > ', '', '//# '],
      ['/#\n  > one\n  > two', '\n#/', '/#\n  > one\n  > two\n  > '],
      ['/#\n  > one\n  >   ', '\n#/', '/#\n  > one\n  '],
      ['/#\n  > first', 'second\n#/', '/#\n  > first\n  > ']
    ]) {
      const view = editor(before + after, before.length)
      assert.ok(view.enter(), before)
      assert.equal(view.state.sliceDoc(), expected + after)
      assert.equal(view.state.selection.main.head, expected.length)
    }
  })

  test('Enter ignores ordinary comments, raw examples and plain paragraphs', () => {
    for (const before of ['// > text', '/#\n  ```\n  > example', '//# a > b', '// - text', '/* 1. text', '//# paragraph', '//# ---', '/#\n  ```\n  - example',
      '/#\n  +++demo\n  1. example', '/#\n  paragraph\n  - text', 'x = "//# - item']) {
      const view = editor(before, before.length)
      assert.equal(view.enter(), false, before)
    }
  })

  test('inline shortcuts insert empty fields with or without an existing closing bracket', () => {
    for (const [start, end] of [['//# ', ''], ['a = 1 //# see ', ' more'], ['/#\n  ', '\n#/'], ['//# [* outer ', ']']]) {
      for (const marker of ['*', '/', '$', '@']) {
        for (const paired of [true, false]) {
          if (!paired && end === ']') continue
          const view = editor(start + '[' + (paired ? ']' : '') + end, start.length + 1)
          assert.equal(view.type(marker), true)
          const extra = marker === '@' ? ' | ' : ''
          assert.equal(view.state.sliceDoc(), start + '[' + marker + ' ' + extra + ']' + end)
          assert.ok(view.state.selection.main.empty)
          assert.equal(view.state.selection.main.head, start.length + 3)
          if (extra) {
            view.dispatch(view.state.replaceSelection('https://example.com'))
            assert.ok(nextSnippetField(view))
            assert.equal(view.state.selection.main.head, view.state.doc.length - end.length - 1)
          }
        }
      }
    }
    for (const [left, right] of [['// [', ']'], ['a = [', ']'], ['//# \\[', ']'],
      ['//# [$ raw [', ']]'], ['/#\n  ```\n  [', ']\n  ```\n#/']]) {
      assert.equal(editor(left + right, left.length).type('*'), false, left)
    }
  })

  test('selected text shortcuts work before the popup opens and cancel on Escape', () => {
    for (const [start, end] of [['//# ', ''], ['/#\n  ', '\n#/']]) {
      const doc = start + 'selected word' + end
      for (const marker of ['*', '/', '$', '@']) {
        const view = editor(doc, start.length, doc.length - end.length)
        assert.equal(view.type(marker), false)
        assert.equal(view.type('['), true)
        closeCompletion(view)
        assert.equal(view.type(marker), false)
        assert.equal(view.type('['), true)
        assert.equal(view.type(marker), true)
        const url = marker === '@' ? 'https://example.com | ' : ''
        assert.equal(view.state.sliceDoc(), start + '[' + marker + ' ' + url + 'selected word]' + end)
        const { from, to } = view.state.selection.main
        assert.equal(view.state.sliceDoc(from, to), url ? 'https://example.com' : '')
      }
    }
  })

  test('inline formats wrap forward and backward selections without consuming surrounding text', () => {
    const text = 'selected café'
    for (const [start, end] of [['//# ', ''], ['a = 1 //# see ', '.'], ['/#\n  see ', '!\n#/']]) {
      for (const reverse of [false, true]) {
        const choices = menu(start, end, true, text, reverse)
        assert.deepEqual(choices.labels, inline)
        for (const [i, prefix] of ['[* ', '[/ ', '[$ ', '[@ https://example.com | '].entries()) {
          const done = choices.pick(inline[i])
          const wrapped = prefix + text + ']'
          assert.equal(done.sliceDoc(), start + wrapped + end)
          const { from, to } = done.selection.main
          if (i === 3) assert.equal(done.sliceDoc(from, to), 'https://example.com')
          else assert.equal(from, start.length + wrapped.length)
        }
      }
    }
    assert.equal(menu('//# ', '', true, '${1:word}').pick(inline[0]).sliceDoc(), '//# [* ${1:word}]')
    assert.equal(menu('//# [$ ', ']', true, 'raw'), null)
    assert.equal(menu('/# ', ' #/', true, 'two\nlines'), null)
    assert.equal(menu('/# ', '', true, 'word #/'), null)
  })

  test('&ND v1 inline completions start empty and reuse a closing bracket', () => {
    for (const [start, end] of [['//# ', ''], ['a = 1 //# text ', ''], ['/#\n  ', '\n#/'], ['/# ', ' #/']]) {
      assert.deepEqual(menu(start + '[', ']' + end).labels, inline)
      for (const [i, label] of inline.entries()) {
        const choice = menu(start + label.slice(0, 2), ']' + end)
        assert.deepEqual(choice.labels, [label])
        for (const source of [choice, menu(start + '[', ']' + end), menu(start + '[', end)]) {
          const done = source.pick(label)
          const format = ['[* ]', '[/ ]', '[$ ]', '[@  | ]'][i]
          assert.equal(done.sliceDoc(), start + format + end)
          assert.ok(done.selection.main.empty)
          assert.equal(done.selection.main.head, start.length + 3)
        }
      }
    }
    assert.equal(menu('//#').pick(inline[0]).sliceDoc(), '//# [* ]')
    assert.deepEqual(menu('//# hello ', '', true).labels, inline)
    assert.deepEqual(menu('//# [* nested [', ']]').labels, inline)
  })

  test('&ND v1 suggestions skip escapes, raw content and unsupported markers', () => {
    for (const [before, after] of [['//# \\[', ']'], ['//# [$ literal [', ']]'], ['//# [+', ']'],
      ['/#\n  ```\n  [', ']\n  ```\n#/'], ['/#\n  +++example\n\n  ', '\n  +++\n#/']]) {
      assert.equal(menu(before, after), null, before)
    }
  })

  test('block suggestions leave empty fields at each writing position', () => {
    const examples = [
      ['# Heading', '# ^'], ['- Item', '- ^'], ['1. Item', '1. ^'], ['> Quote', '> ^'],
      ['---', '---^'], ['``` … ```', '```\n  ^\n  ```'],
      ['| A | B |', '| ^ |  |\n  | --- | --- |\n  |  |  |'],
      ['+++ … +++', '+++^\n  \n  +++']
    ]
    for (let level = 2; level <= 6; level++) {
      const hashes = '#'.repeat(level)
      examples.push([hashes + ' Heading', hashes + ' ^'])
    }
    for (const [label, expected] of examples) {
      for (const [start, end] of [['/#\n  ', '\n#/'], ['//# ', '']]) {
        if (!end && expected.includes('\n')) continue
        const prefix = label.split(' ')[0]
        const done = menu(start + prefix, end).pick(label)
        assert.equal(done.sliceDoc(), start + expected.replace('^', '') + end)
        assert.equal(done.selection.main.empty, true)
        assert.equal(done.selection.main.head, start.length + expected.indexOf('^'))
      }
    }
  })

  test('block templates start at paragraph boundaries and parse as embedded v1', () => {
    const start = '  /#\n    ', end = '\n  #/'
    const choices = menu(start, end)
    assert.ok(choices.labels.includes('| A | B |'))
    assert.ok(!menu('//# ').labels.includes('| A | B |'))
    assert.deepEqual(menu(start + 'paragraph\n    ', end).labels, inline)
    assert.deepEqual(menu(start + 'paragraph\n\n    ##', end).labels, ['## Heading'])
    for (const label of choices.labels) {
      let done = choices.pick(label)
      const fields = {
        '---': [], '[@ URL | label]': ['https://example.com', 'label'],
        '| A | B |': ['A', 'B', '1', '2'], '+++ … +++': ['example', 'content']
      }
      for (const [i, content] of (fields[label] ?? ['text']).entries()) {
        if (i) assert.ok(nextSnippetField({ state: done, dispatch(tr) { done = tr.state } }))
        assert.ok(done.selection.main.empty)
        done = done.update(done.replaceSelection(content)).state
      }
      const text = done.sliceDoc()
      assert.ok(text.startsWith(start) && text.endsWith(end))
      const body = text.slice(start.length, -end.length).replaceAll('\n    ', '\n')
      const result = parseAnd(body, { version: 'v1', mode: 'strict' })
      assert.equal(result.ok, true, body)
      assert.equal(result.version, 'v1')
      assert.deepEqual(analyze(text).diagnostics, [], label)
    }
  })
}
