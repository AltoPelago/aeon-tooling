import { documentId } from './workspace.js'
import { foldState } from '@codemirror/language'
import { EditorState, Text } from '@codemirror/state'
import { closeCompletion } from '@codemirror/autocomplete'

// CodeMirror Text is immutable. Cursor moves and background tabs can reuse
// their last serialized source and loaded baseline.
const strings = new WeakMap()
function source(doc) {
  if (!strings.has(doc)) strings.set(doc, doc.toString())
  return strings.get(doc)
}

export class DocumentTabs {
  items = []
  active = null

  constructor(editor) {
    this.editor = editor
    this.view = editor.view
    this.extensions = editor.extensions
  }

  add(name, doc = '', anchor = 0) {
    if (!name) {
      const names = new Set(this.items.map(tab => tab.name))
      name = 'untitled.aeon'
      for (let i = 2; names.has(name); i++) name = 'untitled-' + i + '.aeon'
    }
    const state = EditorState.create({ doc, extensions: this.extensions, selection: { anchor } })
    const tab = { id: documentId(), name, state, original: state.doc }
    this.items.push(tab)
    return tab
  }

  blankRecord() {
    const state = EditorState.create({ extensions: this.extensions })
    return {
      id: documentId(), name: 'untitled.aeon', type: 'aeon', source: '', original: '',
      editor: JSON.stringify({ selection: state.selection.toJSON(), folds: [] })
    }
  }

  capture() {
    const documents = this.items.map(tab => {
      const state = tab === this.active ? this.view.state : tab.state
      const folds = []
      state.field(foldState).between(0, state.doc.length, (from, to) => { folds.push(from, to) })
      const { scrollTop, scrollLeft } = tab === this.active ? this.view.scrollDOM : tab
      return {
        id: tab.id, name: tab.name, type: 'aeon', source: source(state.doc),
        original: source(tab.original),
        editor: JSON.stringify({ selection: state.selection.toJSON(), folds, scrollTop, scrollLeft })
      }
    })
    return { version: 1, active: this.active.id, documents }
  }

  restore(workspace) {
    const existing = new Map(this.items.map(tab => [tab.id, tab]))
    const items = workspace.documents.map(record => {
      if (record.type !== 'aeon') throw Error('Unsupported document type')
      const tab = existing.get(record.id)
      const current = tab === this.active ? this.view.state : tab?.state
      if (current && source(current.doc) === record.source && source(tab.original) === record.original) {
        return tab
      }
      const { scrollTop, scrollLeft, ...editor } = JSON.parse(record.editor)
      const state = EditorState.fromJSON({ ...editor, doc: record.source },
        { extensions: this.extensions }, { folds: foldState })
      const original = record.source === record.original ? state.doc : Text.of(record.original.split('\n'))
      return { id: record.id, state, original, scrollTop, scrollLeft }
    })
    for (const [i, tab] of items.entries()) tab.name = workspace.documents[i].name
    this.items = items
    if (!items.includes(this.active)) this.active = null
    return items.find(tab => tab.id === workspace.active)
  }

  // Only the visible document needs a live view. Keep the complete CodeMirror
  // state for each background document, including history, selection and folds.
  select(tab) {
    if (this.active === tab) return
    if (this.active) {
      closeCompletion(this.view)
      this.active.state = this.view.state
      this.active.scroll = this.view.scrollSnapshot()
      this.active.scrollTop = this.view.scrollDOM.scrollTop
      this.active.scrollLeft = this.view.scrollDOM.scrollLeft
    }
    this.active = tab
    this.editor.setState(tab.state)
    if (tab.scroll) this.view.dispatch({ effects: tab.scroll })
    else this.view.scrollDOM.scrollTo(tab.scrollLeft ?? 0, tab.scrollTop ?? 0)
  }

  changed(tab) {
    const state = tab === this.active ? this.view.state : tab.state
    return !state.doc.eq(tab.original)
  }

  close(tab) {
    const index = this.items.indexOf(tab)
    this.items.splice(index, 1)
    if (tab === this.active) {
      this.active = null
      return this.items[index] ?? this.items[index - 1] ?? this.add()
    }
    return this.active
  }
}
