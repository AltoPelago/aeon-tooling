import { EditorState, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration, EditorView, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection,
  dropCursor, rectangularSelection, crosshairCursor, highlightActiveLine, keymap
} from '@codemirror/view'
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
import { foldService, foldGutter, foldKeymap, indentOnInput, matchBrackets } from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { lintKeymap } from '@codemirror/lint'

// The compiler worker returns ranges for a specific document revision.
// Invalidate them on edits and refresh the gutter when the reply arrives.
export const setFolds = StateEffect.define()
export const setPairs = StateEffect.define()
function revisionMap(effectType) {
  return StateField.define({
    create: () => new Map(),
    update(value, tr) {
      const effect = tr.effects.find(e => e.is(effectType))
      return effect ? effect.value : tr.docChanged ? new Map() : value
    }
  })
}
const ranges = revisionMap(setFolds)
const partners = revisionMap(setPairs)

const matched = Decoration.mark({ class: 'cm-matchingBracket' })
const unmatched = Decoration.mark({ class: 'cm-nonmatchingBracket' })

// Prefer the character before the caret, as CodeMirror does. Its ordinary
// bracket scanner also works during the wait for a new worker revision.
export function pairDecorations(state) {
  const pairs = state.field(partners)
  const marks = new Map()
  for (const range of state.selection.ranges) {
    if (!range.empty) continue
    const adjacent = [range.head - 1, range.head]
    const known = adjacent.find(pos => pairs.has(pos))
    if (known !== undefined) {
      marks.set(known, matched)
      marks.set(pairs.get(known), matched)
      continue
    }
    for (const pos of adjacent) {
      if (pos < 0 || pos >= state.doc.length) continue
      const char = state.sliceDoc(pos, pos + 1)
      if (!'()[]{}'.includes(char)) continue
      const match = '([{'.includes(char) ? matchBrackets(state, pos, 1) : matchBrackets(state, pos + 1, -1)
      if (!match) continue
      const mark = match.matched ? matched : unmatched
      marks.set(pos, mark)
      if (match.end) marks.set(match.end.from, mark)
      break
    }
  }
  return Decoration.set([...marks].map(([pos, mark]) => mark.range(pos, pos + 1)), true)
}

const pairMatching = [
  partners,
  EditorView.decorations.compute([partners, 'selection', 'doc'], pairDecorations)
]

export const folding = [
  ranges,
  foldService.of((state, from) => state.field(ranges).get(state.doc.lineAt(from).number) ?? null),
  foldGutter({
    foldingChanged: update => update.startState.field(ranges) !== update.state.field(ranges)
  })
]

// CodeMirror's built-in Escape window expires after two seconds. Give
// keyboard users as long as they need, even when a menu consumes Escape.
export function tabNavigation() {
  let armed = false
  function reset(view) {
    if (armed) view.setTabFocusMode(false)
    armed = false
  }
  return EditorView.domEventObservers({
    keydown(event, view) {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        armed = true
        view.setTabFocusMode(true)
        view.dispatch({ effects: EditorView.announce.of('Tab or Shift+Tab now moves focus out of the editor.') })
      } else if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
        reset(view)
      }
    },
    pointerdown(_event, view) { reset(view) },
    blur(_event, view) { reset(view) }
  })
}

// Use individual CodeMirror extensions so the asynchronous gutter replaces
// the default one and the editor keeps its standard keyboard controls.
export const lineNumberExtensions = lineNumbers()
export const activeLineExtensions = [highlightActiveLineGutter(), highlightActiveLine()]
export const pairExtensions = [closeBrackets(), keymap.of(closeBracketsKeymap)]
export const coreSetup = [
  highlightSpecialChars(), history(),
  folding, drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true),
  indentOnInput(), pairMatching, rectangularSelection(),
  crosshairCursor(), highlightSelectionMatches(),
  keymap.of([...defaultKeymap, ...searchKeymap,
    ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap])
]

export const editorSetup = [lineNumberExtensions, activeLineExtensions, pairExtensions, coreSetup]
