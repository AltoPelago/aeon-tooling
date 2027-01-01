import { indentMore, indentLess } from '@codemirror/commands'
import { EditorState, Prec } from '@codemirror/state'
import { tokenize } from '@altopelago/aeon-lexer'
import { grammar } from './grammar.js'
import { indentService, indentUnit } from '@codemirror/language'
import { EditorView, keymap } from '@codemirror/view'
import { insertBracket, selectedCompletion } from '@codemirror/autocomplete'
import { afterKey, isNode, openers, walkPairs } from './structure.js'

export function tab(view) {
  const { state } = view
  if (state.readOnly) return false
  if (state.selection.ranges.some(range => !range.empty)) return indentMore(view)
  view.dispatch(state.update(state.replaceSelection(state.facet(indentUnit)), {
    scrollIntoView: true, userEvent: 'input.indent'
  }))
  return true
}

// Tokenize up to the cursor so an unfinished prose literal still has a
// precise opening span. Only an adjacent > and backtick introduce prose.
function enclosingPair(state, pos) {
  const source = state.doc.sliceString(0, pos)
  const { tokens, errors } = tokenize(source, grammar)
  const unfinished = errors.find(e => e.code === 'UNTERMINATED_STRING' && e.span.end.offset === pos)
  if (unfinished) {
    const start = unfinished.span.start.offset
    const marker = tokens.at(-2)
    if (unfinished.delimiter === '`' && marker?.type === 'RightAngle' && marker.span.end.offset === start)
      return { start, close: '`' }
    return null
  }

  const index = walkPairs(source, tokens).at(-1)
  if (!isNode(tokens, index)) return null
  return { start: tokens[index].span.start.offset, close: '>' }
}

export function enterPair(view) {
  const { state } = view
  if (selectedCompletion(state)?.nodeAction) return false
  const { head, empty } = state.selection.main
  if (state.readOnly || !empty || state.selection.ranges.length !== 1) return false
  const line = state.doc.lineAt(head)
  const before = line.text.slice(0, head - line.from)
  const next = line.text[head - line.from]
  if (!before.includes('<') && !before.includes('>`') && next !== '`') return false
  const pair = enclosingPair(state, head)
  if (!pair) return false
  const opener = state.doc.lineAt(pair.start)
  if (opener.from !== line.from && !(pair.close === '`' && next === '`')) return false
  const base = opener.text.match(/^[ \t]*/)[0]
  const inner = opener.from === line.from ? base + state.facet(indentUnit) : before.match(/^[ \t]*/)[0]
  const insert = '\n' + inner + (next === pair.close ? '\n' + base : '')
  view.dispatch(state.update({
    changes: { from: head, insert },
    selection: { anchor: head + 1 + inner.length },
    scrollIntoView: true, userEvent: 'input'
  }))
  return true
}

function aeonIndent(context, pos) {
  const { state } = context
  const line = state.doc.lineAt(pos)
  const before = line.text.slice(0, pos - line.from)
  const closer = context.textAfterPos(pos).match(/^[ \t]*([>`])/)
  if (closer) {
    const pair = enclosingPair(state, pos + closer[0].length - 1)
    return pair?.close === closer[1] ? context.lineIndent(pair.start) : null
  }
  const closing = context.textAfterPos(pos).match(/^[ \t]*[}\])]/)
  const opening = context.simulatedBreak === pos && /[{[(]/.test(before)
  // Let CodeMirror carry forward the current indent for ordinary lines.
  if (!opening && !closing) return null

  // Only structural tokens count, including when a comment follows an opener.
  const end = pos + (closing?.[0].length ?? 0)
  const { tokens } = tokenize(state.doc.sliceString(0, end), grammar)
  const last = tokens.at(-2) // Skip EOF.
  if (!last) return null
  if (closing) {
    if (last.span.end.offset !== end) return null
    let depth = 0
    for (let i = tokens.length - 2; i >= 0; i--) {
      const token = tokens[i]
      if (token.type === last.type) depth++
      if (openers.get(token.type) === last.type && --depth === 0)
        return context.lineIndent(token.span.start.offset)
    }
  } else if (last.span.start.offset >= line.from && openers.has(last.type)) {
    return context.lineIndent(line.from) + context.unit
  }
  return null
}

export function insertAttributes(view, from, to, text) {
  const { state } = view
  if (text !== '@' || state.readOnly || view.composing || from !== to ||
      state.selection.ranges.length !== 1 || state.selection.main.head !== from ||
      !afterKey(state.doc.sliceString(0, from))) return false
  const at = state.update(state.replaceSelection('@'), { userEvent: 'input.type' })
  const braces = insertBracket(at.state, '{')
  if (!braces) return false
  view.dispatch([at, braces])
  return true
}

// Backslashes also introduce string escapes, so pair them only at a head
// that can carry metadata. A completed identity can then take attributes.
export function insertIdentity(view, from, to, text) {
  const { state } = view
  if (text !== '\\' || state.readOnly || view.composing || from !== to ||
      state.selection.ranges.length !== 1 || state.selection.main.head !== from) return false
  const next = state.sliceDoc(from, from + 1)
  if (next === '\\') {
    const { tokens } = tokenize(state.sliceDoc(0, from + 1), grammar)
    const id = tokens.at(-2)
    if (id?.type !== 'StructuralIdentity' || id.span.end.offset !== from + 1) return false
    view.dispatch(state.update({ selection: { anchor: from + 1 } }))
    return true
  }
  if ((next && !/[\s@:=,>()\]}]/.test(next)) || !afterKey(state.sliceDoc(0, from), false)) return false
  view.dispatch(state.update({
    changes: { from, insert: '\\\\' }, selection: { anchor: from + 1 }, userEvent: 'input.type'
  }))
  return true
}

export const attributes = [
  EditorView.inputHandler.of(insertAttributes),
  EditorView.inputHandler.of(insertIdentity)
]

// The generic quote handler has no AEON syntax tree. Check only pipe
// keystrokes so a literal pipe in prose, a string or a comment stays single.
export function literalPipe(view, from, to, text) {
  const { state } = view
  if (text !== '|' || from !== to || state.readOnly || view.composing ||
      state.selection.ranges.length !== 1 || state.selection.main.head !== from) return false
  const source = state.sliceDoc(0, from)
  const { tokens, errors } = tokenize(source, { ...grammar, includeComments: true })
  const last = tokens.at(-2)
  // SANSA owns its quoted selector text, including incomplete quotes.
  const literal = last?.span.end.offset === from &&
    (last.type === 'LineComment' || last.type === 'SansaAddressLiteral')
  if (!literal && !errors.some(e => e.span?.end.offset === from &&
    ['UNTERMINATED_STRING', 'UNTERMINATED_BLOCK_COMMENT'].includes(e.code))) return false
  view.dispatch(state.update(state.replaceSelection('|'), { userEvent: 'input.type' }))
  return true
}

export const aeonPairs = [
  Prec.high(EditorView.inputHandler.of(literalPipe)),
  EditorState.languageData.of(() => [{
    closeBrackets: {
      brackets: ['{', '[', '(', '<', '"', "'", '`', '|'],
      before: '()]}:;>,=/'
    }
  }])
]

export const indentation = [
  Prec.high(keymap.of([{ key: 'Enter', run: enterPair }])),
  indentService.of(aeonIndent),
  EditorState.languageData.of(() => [{ indentOnInput: /^\s*[>`}\])]$/ }]),
  indentUnit.of('  '),
  keymap.of([{ key: 'Tab', run: tab, shift: indentLess }])
]
