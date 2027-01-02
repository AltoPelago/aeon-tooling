import { EditorSelection, StateEffect, StateField } from '@codemirror/state'
import { keymap } from '@codemirror/view'

const remember = StateEffect.define()
const trail = StateField.define({
  create: () => null,
  update(previous, tr) {
    if (tr.docChanged) return null
    const step = tr.effects.find(effect => effect.is(remember))
    return step ? step.value : tr.selection ? null : previous
  }
})

export function expand(state, offsets) {
  const { ranges, mainIndex } = state.selection
  const next = ranges.slice()
  function consider(i, from, to) {
    const range = ranges[i], best = next[i]
    if (from > range.from || to < range.to || to - from <= range.to - range.from) return
    // At a shared edge prefer the token starting at the caret.
    if (best !== range && (best.to - best.from < to - from ||
        (best.to - best.from === to - from && best.from >= from))) return
    next[i] = range.anchor === range.from ? EditorSelection.range(from, to) : EditorSelection.range(to, from)
  }
  ranges.forEach((range, i) => {
    const word = state.wordAt(range.from)
    if (word) consider(i, word.from, word.to)
  })
  for (let p = 0; p < offsets.length; p += 2) {
    const from = offsets[p], to = offsets[p + 1]
    // Selections are ordered. Skip cursors before this syntax range.
    let lo = 0, hi = ranges.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (ranges[mid].from < from) lo = mid + 1
      else hi = mid
    }
    for (let i = lo; i < ranges.length && ranges[i].to <= to; i++) consider(i, from, to)
  }
  return EditorSelection.create(next, mainIndex)
}

export function structuralSelection(worker) {
  let index, pending, id = 0, stopped = false

  function reset() {
    id++
    index = undefined
    pending?.resolve(null)
    pending = undefined
  }

  function step(view, grow) {
    const { state } = view
    const previous = state.field(trail)
    const selection = grow ? expand(state, index) : previous?.selection
    if (!selection || selection.eq(state.selection)) return false
    const history = grow ? { selection: state.selection, previous } : previous.previous
    view.dispatch({ selection, effects: remember.of(history), scrollIntoView: true, userEvent: 'select.structural' })
    return true
  }

  // Queue repeated keystrokes during the first parse, but discard them if
  // the user moves the selection or switches documents while waiting.
  async function run(view, grow) {
    if (stopped) return false
    if (pending && pending.selection !== view.state.selection) reset()
    if (index || (!grow && !pending)) return step(view, grow)
    if (!pending) {
      pending = { ...Promise.withResolvers(), selectionId: ++id, selection: view.state.selection }
      worker.postMessage({ selectionId: id, source: view.state.doc.toString() })
    }
    const request = pending
    if (!await request.promise || stopped || request.selectionId !== id ||
        request.selection !== view.state.selection) return false
    const changed = step(view, grow)
    request.selection = view.state.selection
    return changed
  }

  const command = grow => view => { run(view, grow); return true }
  return {
    run, reset,
    destroy() { stopped = true; reset() },
    receive({ selectionId, offsets }) {
      if (pending?.selectionId !== selectionId) return
      index = offsets
      pending.resolve(index)
      pending = undefined
    },
    extensions: [trail, keymap.of([
      { key: 'Mod-i', run: command(true) },
      { key: 'Shift-Alt-ArrowRight', mac: 'Ctrl-Shift-Meta-ArrowRight', run: command(true) },
      { key: 'Shift-Alt-ArrowLeft', mac: 'Ctrl-Shift-Meta-ArrowLeft', run: command(false) }
    ])]
  }
}
