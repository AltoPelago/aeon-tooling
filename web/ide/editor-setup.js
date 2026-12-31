import { EditorState, StateEffect, StateField } from '@codemirror/state'
import {
  lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection,
  dropCursor, rectangularSelection, crosshairCursor, highlightActiveLine, keymap
} from '@codemirror/view'
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
import { foldService, foldGutter, foldKeymap, indentOnInput, bracketMatching } from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { lintKeymap } from '@codemirror/lint'

// The compiler worker returns ranges for a specific document revision.
// Invalidate them on edits and refresh the gutter when the reply arrives.
export const setFolds = StateEffect.define()
const ranges = StateField.define({
  create: () => new Map(),
  update(value, tr) {
    const effect = tr.effects.find(e => e.is(setFolds))
    return effect ? effect.value : tr.docChanged ? new Map() : value
  }
})

export const folding = [
  ranges,
  foldService.of((state, from) => state.field(ranges).get(state.doc.lineAt(from).number) ?? null),
  foldGutter({
    foldingChanged: update => update.startState.field(ranges) !== update.state.field(ranges)
  })
]

// Use individual CodeMirror extensions so the asynchronous gutter replaces
// the default one and the editor keeps its standard keyboard controls.
export const editorSetup = [
  lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(),
  folding, drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true),
  indentOnInput(), bracketMatching(), closeBrackets(), rectangularSelection(),
  crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(),
  keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap,
    ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap])
]
