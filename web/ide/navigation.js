import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, keymap, showPanel } from '@codemirror/view'

export const setNavigation = StateEffect.define()
const setResults = StateEffect.define()
const index = StateField.define({
  create: () => [],
  update(hits, tr) {
    if (tr.docChanged) return []
    return tr.effects.find(e => e.is(setNavigation))?.value ?? hits
  }
})

// Prefer a token starting at the caret, then allow the caret just after it.
export function hitAt(hits, pos) {
  let low = 0, high = hits.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (hits[mid].from <= pos) low = mid + 1
    else high = mid
  }
  const hit = hits[low - 1]
  return hit && pos <= hit.to ? hit : null
}

export function groupAt(hits, pos) {
  return hitAt(hits, pos)?.group ?? null
}

const declaration = Decoration.mark({ class: 'aeon-definition' })
const use = Decoration.mark({ class: 'aeon-reference' })
const highlights = EditorView.decorations.compute([index, 'selection'], state => {
  const range = state.selection.main
  const group = groupAt(state.field(index), range.head)
  if (!group?.references.length) return Decoration.none
  const { definition, references } = group
  const marks = [declaration.range(definition.from, definition.to)]
  for (const ref of references) {
    for (const part of ref.parts) marks.push(use.range(part.from, part.to))
  }
  return Decoration.set(marks, true)
})

export function location(state, { from, to, kind = 'definition' }) {
  const line = state.doc.lineAt(from)
  return { from, to, kind, line: line.number, column: from - line.from + 1 }
}

function reveal(view, from) {
  view.dispatch({ selection: { anchor: from }, scrollIntoView: true })
  view.focus()
}

const results = StateField.define({
  create: () => null,
  update(panel, tr) {
    if (tr.docChanged) return null
    for (const effect of tr.effects) if (effect.is(setResults)) return effect.value
    return panel
  },
  provide: field => showPanel.from(field)
})

function closeResults(view) {
  if (!view.state.field(results)) return false
  view.dispatch({ effects: setResults.of(null) })
  view.focus()
  return true
}

function referencePanel(view, { path, definition, references }) {
  const doc = view.dom.ownerDocument
  const dom = doc.createElement('section')
  dom.className = 'aeon-references'
  dom.setAttribute('aria-label', 'References to ' + path)
  const title = doc.createElement('div')
  title.textContent = path + ' · ' + references.length + (references.length === 1 ? ' reference' : ' references')
  const close = doc.createElement('button')
  close.type = 'button'
  close.textContent = 'Close'
  close.onclick = () => closeResults(view)
  title.append(close)
  dom.append(title)
  dom.onkeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeResults(view)
    }
  }
  for (const { from, line, column, kind } of [definition, ...references]) {
    const button = doc.createElement('button')
    button.type = 'button'
    const label = doc.createElement('span')
    label.textContent = kind + ' · ' + line + ':' + column
    const code = doc.createElement('code')
    // A generated line can contain thousands of uses. Keep each result
    // bounded and centre it on the matching expression.
    const source = view.state.doc.line(line)
    const start = Math.max(source.from, from - 64)
    const end = Math.min(source.to, from + 128)
    code.textContent = (start > source.from ? '…' : '') + view.state.sliceDoc(start, end).trim() +
      (end < source.to ? '…' : '')
    button.append(label, code)
    button.onclick = () => reveal(view, from)
    dom.append(button)
  }
  return { dom, mount() { dom.children[1].focus({ preventScroll: true }) } }
}

// Hosts may replace the default panel without implementing their own
// keyboard handlers, hit testing or compiler integration.
export function navigation(onReferences, whenReady) {
  function current(view, pos = view.state.selection.main.head) {
    return groupAt(view.state.field(index), pos)
  }
  function getDefinition(view, pos) {
    const group = current(view, pos)
    return group ? location(view.state, group.definition) : null
  }
  function findReferences(view, pos) {
    return current(view, pos)?.references.map(ref => location(view.state, ref)) ?? []
  }
  function goToDefinition(view, pos) {
    const definition = getDefinition(view, pos)
    if (!definition) return false
    reveal(view, definition.from)
    return true
  }
  function showReferences(view, pos) {
    const group = current(view, pos)
    if (!group) return false
    const result = {
      path: group.path,
      definition: getDefinition(view, pos),
      references: findReferences(view, pos)
    }
    if (onReferences) onReferences(result)
    else view.dispatch({ effects: setResults.of(view => referencePanel(view, result)) })
    return true
  }
  function command(run) {
    return view => {
      const pos = view.state.selection.main.head
      whenReady(() => {
        if (view.state.selection.main.head !== pos) return
        if (!run(view, pos)) view.dispatch({ effects: EditorView.announce.of('No binding at the cursor.') })
      })
      return true
    }
  }
  const extensions = [
    results,
    keymap.of([
      { key: 'F12', run: command(goToDefinition) },
      { key: 'Shift-F12', run: command(showReferences) },
      { key: 'Escape', run: closeResults }
    ]),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const mac = /Mac|iPhone|iPad/.test(view.dom.ownerDocument.defaultView.navigator.platform)
        if (event.button !== 0 || !(mac ? event.metaKey : event.ctrlKey) || event.shiftKey || event.altKey) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (pos == null) return false
        const hit = current(view, pos)
        if (!hit || (pos >= hit.definition.from && pos <= hit.definition.to)) return false
        return goToDefinition(view, pos)
      }
    })
  ]
  return { index, highlights, controls: extensions, extensions: [index, highlights, extensions], getDefinition, findReferences, goToDefinition, showReferences }
}
