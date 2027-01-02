import { indentMore, indentLess, insertBlankLine } from '@codemirror/commands'
import { EditorSelection, EditorState, Prec } from '@codemirror/state'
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
    view.dispatch(state.update({ selection: { anchor: from + 1 }, userEvent: 'input.type' }))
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

// The first and second characters are the opening and closing markers.
export const commentForms = new Map([
  ['**', 'Plain note'],
  ['##', 'Document a value'],
  ['@@', 'Attach an annotation'],
  ['??', 'Offer a hint'],
  ['{}', 'Describe the structure'],
  ['[]', 'Add profile information'],
  ['()', 'Give instructions']
])

export function commentBlock(state, from, to, pair) {
  const close = pair[1] + '/'
  const end = state.sliceDoc(to, to + 2) === close ? to + 2 : to
  return valueBlock(state, from, end, '/' + pair, '/')
}

export function insertComment(view, from, to, text) {
  const { state } = view
  const { main, ranges } = state.selection
  if (state.readOnly || view.composing || main.from !== from || main.to !== to) return false
  if (text === '/' && !main.empty) {
    const wrapped = state.changeByRange(range => {
      if (range.empty) return { range }
      return {
        changes: [{ from: range.from, insert: '/* ' }, { from: range.to, insert: ' */' }],
        range: EditorSelection.range(range.anchor + 3, range.head + 3)
      }
    })
    view.dispatch(state.update(wrapped, { scrollIntoView: true, userEvent: 'input' }))
    return true
  }

  if (!main.empty || ranges.length !== 1 || !from || state.sliceDoc(from - 1, from) !== '/') return false
  const pair = [...commentForms.keys()].find(markers => markers[0] === text)
  if (!pair) return false
  // Only expand a new opener, never a lookalike inside text or another comment.
  const { tokens } = tokenize(state.sliceDoc(0, from) + text, { ...grammar, includeComments: true })
  const last = tokens.at(-2)
  if (last?.type !== 'BlockComment' || last.span.start.offset !== from - 1) return false
  view.dispatch(state.update(commentBlock(state, from - 1, to, pair), {
    userEvent: text === '#' ? 'input.type' : 'input'
  }))
  return true
}

export function insertChildren(view, from, to, text) {
  const { state } = view
  if (text !== '(' || state.readOnly || view.composing || from !== to ||
      state.selection.ranges.length !== 1 || !state.selection.main.empty ||
      state.selection.main.head !== from) return false
  const line = state.doc.lineAt(from)
  const after = state.sliceDoc(from, line.to)
  if (!/^\s*(?:$|[>,}\])]|\/\/|\/\*)/.test(after)) return false
  const source = state.sliceDoc(0, from)
  const { tokens, errors } = tokenize(source, { ...grammar, includeComments: true })
  if (errors.some(e => e.span?.end.offset === from)) return false
  const last = tokens.at(-2)
  if (!last || last.type === 'LineComment' || last.type === 'RightParen') return false
  const open = walkPairs(source, tokens).at(-1)
  if (!isNode(tokens, open) || tokens[open - 2]?.type === 'Colon' || open === tokens.length - 2) return false
  const suffix = /^\s*>/.test(state.sliceDoc(from)) || /^\s*\/\*/.test(after) ? '' : '>'
  view.dispatch(state.update(valueBlock(state, from, to, '()', suffix), { userEvent: 'input' }))
  return true
}

// Expand the replacement back to '=' only when its left space is missing.
// Preserve any whitespace already typed between the operator and the value.
export function valueSpacing(before, equals, end) {
  const gap = before.slice(equals + 1, end)
  if (equals > 0 && !/\s/.test(before[equals - 1]))
    return { back: end - equals, lead: ' =' + (gap || ' ') }
  return { back: 0, lead: gap ? '' : ' ' }
}

export function insertValueBlock(view, from, to, text) {
  const { state } = view
  const block = text === '>' || text === '{'
  if (!block && !['"', "'", '`', '|', '(', '['].includes(text)) return false
  if (state.readOnly || view.composing || from !== to ||
      state.selection.ranges.length !== 1 || !state.selection.main.empty ||
      state.selection.main.head !== from) return false
  const line = state.doc.lineAt(from)
  const input = state.sliceDoc(line.from, from)
  const before = input.trimEnd()
  // @ already supplied the braces. Accept a literal @{ keystroke sequence too.
  if (text === '{' && before.endsWith('@{') && state.sliceDoc(from, from + 1) === '}' &&
      afterKey(state.sliceDoc(0, from - 2))) return true
  if (!before.endsWith('=') || !/^\s*(?:$|[,}\])]|\/\/)/.test(state.sliceDoc(from, line.to))) return false

  // A trailing equals sign can also be part of a comment or multiline literal.
  const end = line.from + before.length
  const { tokens } = tokenize(state.sliceDoc(0, end), grammar)
  const equals = tokens.at(-2)
  if (equals?.type !== 'Equals' || equals.span.end.offset !== end) return false

  const { back, lead } = valueSpacing(input, before.length - 1, input.length)
  if (!block) {
    if (!lead) return false
    const space = state.update({
      changes: { from: from - back, to, insert: lead },
      selection: { anchor: from - back + lead.length }, userEvent: 'input.type'
    })
    const pair = insertBracket(space.state, text)
    if (!pair) return false
    view.dispatch([space, pair])
    return true
  }
  const template = lead + (text === '{' ? '{}' : '>``')
  view.dispatch(state.update(valueBlock(state, from - back, to, template), { userEvent: 'input' }))
  return true
}

export function valueBlock(state, from, to, template, suffix = '') {
  const base = state.doc.lineAt(from).text.match(/^[ \t]*/)[0]
  const opening = template.slice(0, -1) + '\n' + base + state.facet(indentUnit)
  return {
    changes: { from, to, insert: opening + '\n' + base + template.at(-1) + suffix },
    selection: { anchor: from + opening.length },
    scrollIntoView: true
  }
}

export const aeonPairs = [
  Prec.high(EditorView.inputHandler.of(insertComment)),
  Prec.high(EditorView.inputHandler.of(insertChildren)),
  Prec.high(EditorView.inputHandler.of(insertValueBlock)),
  Prec.high(EditorView.inputHandler.of(literalPipe)),
  EditorState.languageData.of(() => [{
    closeBrackets: {
      brackets: ['{', '[', '(', '<', '"', "'", '`', '|'],
      before: '()]}:;>,=/'
    }
  }])
]

export const indentation = [
  Prec.high(keymap.of([{ key: 'Enter', run: enterPair, shift: insertBlankLine }])),
  indentService.of(aeonIndent),
  EditorState.languageData.of(() => [{ indentOnInput: /^\s*[>`}\])]$/ }]),
  indentUnit.of('  '),
  keymap.of([{ key: 'Tab', run: tab, shift: indentLess }])
]
