import { RangeSet, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, gutterLineClass } from '@codemirror/view'

// A host runtime can report an error after applying a profile or transforming
// the input. The host maps that location back to one-based source coordinates.
export function createDiagnosticMarker() {
  const set = StateEffect.define()
  const gutter = new class extends GutterMarker {
    elementClass = 'aeon-diagnostic-gutter'
  }()
  const highlight = Decoration.mark({ class: 'aeon-diagnostic-line' })
  const empty = Decoration.line({ class: 'aeon-diagnostic-end' })
  const extension = StateField.define({
    create: () => null,
    update(previous, tr) {
      if (tr.docChanged) return null
      const effect = tr.effects.find(e => e.is(set))
      return effect ? effect.value : previous
    },
    provide: field => [
      EditorView.decorations.from(field, value => value?.marks ?? Decoration.none),
      gutterLineClass.from(field, value => value?.gutter ?? RangeSet.empty)
    ]
  })
  function show(view, line, column) {
    const { doc } = view.state
    let value = null
    if (Number.isInteger(line) && line > 0 && line <= doc.lines) {
      const row = doc.line(line)
      const offset = Number.isInteger(column) && column > 0 ? column - 1 : 0
      const from = Math.min(row.from + offset, row.to)
      value = {
        marks: Decoration.set([from < row.to ? highlight.range(from, row.to) : empty.range(row.from)]),
        gutter: RangeSet.of([gutter.range(row.from)])
      }
    }
    view.dispatch({ effects: set.of(value) })
  }
  return { extension, show }
}
