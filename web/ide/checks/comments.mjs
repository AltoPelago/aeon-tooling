import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { insertCompletionText } from '@codemirror/autocomplete'
import { indentation } from '../indentation.js'

export function checkComments(analyze, suggestions) {
  function menu(doc) {
    return suggestions(doc.split('\n').at(-1), structuredClone(analyze(doc)), false, doc.length)
  }

  test('slash describes each line and block form and offers host directives only in the header', () => {
    const lines = ['//', '//#', '//@', '//?', '//{', '//[', '//(']
    const blocks = ['/* … */', '/# … #/', '/@ … @/', '/? … ?/', '/{ … }/', '/[ … ]/', '/( … )/']
    for (const doc of ['/', '#!/usr/bin/env aeon\n/', '  /', 'a = 1 /', 'a = 1\n/']) {
      const { prefix, options } = menu(doc)
      assert.equal(prefix, '/')
      const host = doc === '/' || doc.startsWith('#!')
      assert.deepEqual(options.filter(o => o.label.startsWith('//')).map(o => o.label),
        host ? [...lines, '//!'] : lines)
      assert.deepEqual(options.filter(o => !o.label.startsWith('//')).map(o => o.label), blocks)
      for (const option of options) {
        assert.match(option.detail, /^(Line|Block) · .+/)
        const pos = doc.length
        const view = {
          state: EditorState.create({ doc, selection: { anchor: pos }, extensions: indentation }),
          dispatch(tr) { this.state = tr.state }
        }
        const start = doc.slice(0, -1)
        if (option.label.startsWith('//')) {
          view.dispatch(view.state.update(insertCompletionText(view.state, option.apply, pos - 1, pos)))
          assert.equal(view.state.sliceDoc(), start + option.label + ' ')
          assert.equal(view.state.selection.main.head, view.state.doc.length)
        } else {
          option.apply(view, option, pos - 1, pos)
          const [open, close] = option.label.split(' … ')
          const base = doc === '  /' ? '  ' : ''
          const middle = start + open + '\n' + base + '  '
          assert.equal(view.state.sliceDoc(), middle + '\n' + base + close)
          assert.equal(view.state.selection.main.head, middle.length)
        }
        assert.deepEqual(analyze(view.state.sliceDoc()).diagnostics, [], option.label)
      }
    }
  })

  test('a second slash keeps only line forms and replaces both slashes on acceptance', () => {
    for (const doc of ['//', '#!/usr/bin/env aeon\n//', '  //', 'a = 1 //', 'a = 1\n//']) {
      const { prefix, options } = menu(doc)
      assert.equal(prefix, '//')
      const lines = menu(doc.slice(0, -1)).options.filter(o => o.label.startsWith('//'))
      assert.deepEqual(options, lines)
      for (const option of options) {
        const pos = doc.length
        const state = EditorState.create({ doc, selection: { anchor: pos } })
        const done = state.update(insertCompletionText(state, option.apply, pos - prefix.length, pos)).state
        assert.equal(done.sliceDoc(), doc.slice(0, -2) + option.label + ' ')
        assert.equal(done.selection.main.head, done.doc.length)
      }
    }
  })

  test('slash inside text, comments and time zone names does not offer comments', () => {
    for (const doc of ['///', '// note //', 'a = 1 // /', '/* /', '/* done */', '/#\n/', 'a = "https:/',
      'a = >`\n/', 'a = 2027-01-02T19:12:00&Australia/']) {
      assert.equal(menu(doc), undefined, doc)
    }
  })
}
