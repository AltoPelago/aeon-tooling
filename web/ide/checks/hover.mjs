import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { getHover, hoverExtensions, setHovers } from '../hover.js'

export function checkHover(analyze) {
  function editor(doc) {
    const state = EditorState.create({ doc, extensions: hoverExtensions(false) })
    const { hovers, diagnostics } = analyze(doc)
    assert.deepEqual(diagnostics, [])
    return state.update({ effects: setHovers.of(structuredClone(hovers)) }).state
  }

  test('keys and literal values share the exact declaration, datatype and use count', () => {
    const doc = 'root = { size:int32 = 42 }\nx = ~root.size\ny = ~>root.size'
    const state = editor(doc)
    for (const [text, kind] of [['size', 'key'], ['42', 'value'], ['~root', 'clone'], ['~>root', 'pointer']]) {
      const info = getHover(state, doc.indexOf(text))
      assert.equal(info.kind, kind)
      assert.equal(info.path, '$.root.size')
      assert.equal(info.type, 'int32')
      assert.equal(info.literalType, 'number')
      assert.ok(info.declared)
      assert.equal(info.preview, '42')
      assert.deepEqual(info.definition, { from: 9, to: 13, kind: 'definition', line: 1, column: 10 })
      assert.equal(info.referenceCount, 2)
    }
    assert.equal(getHover(state, doc.indexOf('x =')).preview, '~root.size')
  })

  test('hover distinguishes nested containers, list slots, tags and metadata', () => {
    const doc = 'items = [{ "full name" = "Ada" }, { other = true }]\n<card@{label = "Hello"}("text")>'
    const state = editor(doc)
    const at = text => getHover(state, doc.indexOf(text))
    assert.equal(at('items').preview, '2 items')
    assert.equal(at('{').preview, '1 field')
    assert.equal(at('"Ada"').path, '$.items[0].["full name"]')
    assert.equal(at('true').path, '$.items[1].other')
    assert.equal(at('true').declared, false)
    assert.equal(at('card').preview, '1 child')
    assert.equal(at('label').path, '$.card.@.label')
    assert.equal(at('"Hello"').preview, '"Hello"')
    assert.equal(at('text').path, '$.card[0]')
  })

  test('hover preserves direct target semantics, literal spelling and concrete temporal types', () => {
    const doc = 'time = 2027-01-02T19:12:00&Australia/Melbourne\ncopy = ~time\np = ~>copy\naddress = $.time'
    const state = editor(doc)
    assert.equal(getHover(state, 0).type, 'wtc')
    assert.equal(getHover(state, doc.indexOf('~time')).preview, '2027-01-02T19:12:00&Australia/Melbourne')
    assert.equal(getHover(state, doc.indexOf('~>')).path, '$.copy')
    assert.equal(getHover(state, doc.indexOf('~>')).preview, '~time')
    assert.equal(getHover(state, doc.indexOf('$.')).type, 'sansa')
  })

  test('mouse hits respect boundaries and ignore comments, separators and whitespace', () => {
    const doc = 'a = 1\nb = ~ /* note */ a\n//# ~a'
    const state = editor(doc)
    assert.equal(getHover(state, 1, -1).kind, 'key')
    assert.equal(getHover(state, 1, 1), null)
    for (const pos of [doc.indexOf('='), doc.indexOf('note'), doc.lastIndexOf('~a')]) {
      assert.equal(getHover(state, pos), null)
    }
    assert.equal(getHover(state, doc.indexOf('a\n//')).kind, 'clone')
    const edited = state.update({ changes: { from: 0, insert: 'x' } }).state
    assert.equal(getHover(edited, 1), null)
  })

  test('unresolved and forward references have no target card', () => {
    for (const doc of ['a = ~missing', 'a = ~>b\nb = 2']) {
      const state = EditorState.create({ doc, extensions: hoverExtensions(false) })
      const { hovers } = analyze(doc)
      const updated = state.update({ effects: setHovers.of(hovers) }).state
      assert.equal(getHover(updated, doc.indexOf('~')), null)
    }
  })

  test('multiline previews are bounded without splitting a surrogate pair', () => {
    const doc = 'a = >`\n' + 'a'.repeat(157) + '🌍' + 'x'.repeat(70) + '\n`'
    const info = getHover(editor(doc), doc.indexOf('🌍'))
    assert.equal(info.type, 'prose')
    assert.equal(info.preview, '>`\n' + 'a'.repeat(157) + '…')
  })
}
