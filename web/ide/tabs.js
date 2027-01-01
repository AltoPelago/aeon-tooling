import { EditorState } from '@codemirror/state'
import { closeCompletion } from '@codemirror/autocomplete'

export class DocumentTabs {
  items = []
  active = null

  constructor(view, extensions) {
    this.view = view
    this.extensions = extensions
  }

  add(name, doc = '', anchor = 0) {
    if (!name) {
      const names = new Set(this.items.map(tab => tab.name))
      name = 'untitled.aeon'
      for (let i = 2; names.has(name); i++) name = 'untitled-' + i + '.aeon'
    }
    const state = EditorState.create({ doc, extensions: this.extensions, selection: { anchor } })
    const tab = { name, state, original: state.doc }
    this.items.push(tab)
    return tab
  }

  // Only the visible document needs a live view. Keep the complete CodeMirror
  // state for each background document, including history, selection and folds.
  select(tab) {
    if (this.active === tab) return
    if (this.active) {
      closeCompletion(this.view)
      this.active.state = this.view.state
      this.active.scroll = this.view.scrollSnapshot()
    }
    this.active = tab
    this.view.setState(tab.state)
    if (tab.scroll) this.view.dispatch({ effects: tab.scroll })
    else this.view.scrollDOM.scrollTo(0, 0)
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
