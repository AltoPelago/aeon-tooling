import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'

export const setPreviews = StateEffect.define()

// Reuse the parsed decorations on cursor moves. Keep unrelated comments
// rendered while the worker checks a new document revision.
export const previews = StateField.define({
  create: () => [],
  update(blocks, tr) {
    const effect = tr.effects.find(e => e.is(setPreviews))
    if (effect) return effect.value.map(site => ({
      // Inclusive cursor positions. A trailing //# opens for the entire line,
      // including its end, while a block closes just after its final slash.
      from: site.line ? tr.newDoc.lineAt(site.from).from : site.from - 2,
      to: site.line ? site.to : site.to + 1,
      marks: Decoration.set(site.preview.map(([from, to, name]) =>
        (name ? Decoration.mark({ class: name }) : Decoration.replace({})).range(from, to)), true)
    }))
    if (!tr.docChanged) return blocks
    return blocks.filter(b => !tr.changes.touchesRange(b.from, b.to)).map(b => ({
      from: tr.changes.mapPos(b.from, 1),
      to: tr.changes.mapPos(b.to, -1),
      marks: b.marks.map(tr.changes)
    }))
  },
  provide: field => EditorView.decorations.computeN([field, 'selection'], state =>
    state.field(field).filter(block => !state.selection.ranges.some(range =>
      range.from <= block.to && range.to >= block.from)).map(block => block.marks))
})
