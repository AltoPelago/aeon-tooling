import { compile } from '@altopelago/aeon-core'
import { tokenize } from '@altopelago/aeon-lexer'
import { grammar } from './grammar.js'
import { walkPairs } from './structure.js'
import { literalType } from './value-types.js'

const closers = new Map([['LeftBrace', '}'], ['LeftBracket', ']'], ['LeftParen', ')'], ['LeftAngle', '>']])
const commentEnds = new Map([['*', '*'], ['#', '#'], ['@', '@'], ['?', '?'], ['[', ']'], ['{', '}'], ['(', ')']])
const fix = (title, from, to, insert) => ({ title, from, to, insert })
const add = (title, at, text) => fix(title, at, at, text)

// An unquoted string must be exactly one scalar. Never promote text
// containing operators, comments or further bindings into AEON syntax.
function scalar(text) {
  if (!text) return false
  const { tokens, errors } = tokenize(text, { ...grammar, includeComments: true })
  return !errors.length && tokens.length === 2 && tokens[0].span.start.offset === 0 &&
    tokens[0].span.end.offset === text.length &&
    ['Number', 'True', 'False', 'Yes', 'No', 'On', 'Off', 'Date', 'Time', 'DateTime', 'HexLiteral', 'SymbolicLiteral'].includes(tokens[0].type)
}

function typeFixes(source, tokens, i, values, issue) {
  const value = tokens[i], equals = tokens[i - 1], previous = tokens[i - 2]
  if (equals?.type !== 'Equals' || !previous) return []
  const annotation = values.values.get(equals.span.start.offset)
  const offset = annotation?.offset ?? (previous.type === 'Colon' ? previous.span.start.offset : previous.span.end.offset)
  const site = values.sites.get(offset)
  const type = literalType(site)
  if (!type || site.interrupted) return []
  if (issue.code === 'UNTYPED_VALUE_IN_STRICT_MODE')
    return [add('Add :' + type, offset, ':' + type)]
  if (issue.expected === 'type name' && previous.type === 'Colon')
    return [add('Insert datatype ' + type, previous.span.end.offset, type)]
  if (!annotation || site.start == null) return []
  const options = []
  const from = value.span.start.offset, to = value.span.end.offset
  if (value.type === 'String' && scalar(value.value))
    options.push(fix(value.value.length > 60 ? 'Remove quotes' : 'Use unquoted ' + value.value, from, to, value.value))
  if (annotation.name === 'string' && scalar(source.slice(from, to)))
    options.push(fix('Convert to a string', from, to, JSON.stringify(source.slice(from, to))))
  if (['boolean', 'bool'].includes(annotation.name) && type === 'toggle') {
    const text = ['on', 'yes'].includes(value.value) ? 'true' : 'false'
    options.push(fix('Use ' + text, from, to, text))
  }
  if (type !== annotation.name) options.push(fix('Change datatype to :' + type, site.start, site.end, type))
  return options
}

// Generate small candidate edits from the same tokens used for completion.
// Expensive recompilation only runs when a host actually requests a fix.
export function quickFixCandidates(source, errors, tokens, values, pairs) {
  if (!errors.length || errors.some(e => e.code.endsWith('_EXCEEDED'))) return []
  const starts = new Map(), ends = new Map()
  tokens.forEach(({ span, type }, i) => {
    starts.set(span.start.offset, i)
    if (type !== 'EOF') ends.set(span.end.offset, i)
  })
  let missingClosers
  return errors.map(issue => {
    if (!issue.span) return []
    const from = issue.span.start.offset, to = issue.span.end.offset
    const i = starts.get(from)
    const token = tokens[i], previous = tokens[i - 1]
    switch (issue.code) {
      case 'DATATYPE_LITERAL_MISMATCH':
      case 'UNTYPED_VALUE_IN_STRICT_MODE': {
        // Published diagnostics span the binding. Local ones may only span
        // the value. Both end at the last token of the assigned value.
        let start = ends.get(to)
        if (['RightBrace', 'RightBracket', 'RightParen'].includes(tokens[start]?.type))
          start = starts.get(pairs.get(to - 1))
        return typeFixes(source, tokens, start, values, issue)
      }
      case 'UNTERMINATED_STRING':
        return [add('Close string with ' + issue.delimiter, to, issue.delimiter)]
      case 'UNTERMINATED_SYMBOLIC_LITERAL':
        return [add('Close symbol with |', to, '|')]
      case 'UNTERMINATED_BLOCK_COMMENT': {
        const end = commentEnds.get(source[from + 1])
        return end ? [add('Close comment with ' + end + '/', to, end + '/')] : []
      }
      case 'MISSING_REFERENCE_TARGET': {
        const text = source.slice(from, to)
        const match = /^~>?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)$/.exec(text)
        return match ? [{ missing: match[1], from: to - match[1].length, to }] : []
      }
      case 'SYNTAX_ERROR': break
      default: return []
    }
    if (issue.expected === 'type name' && token?.type === 'Equals')
      return typeFixes(source, tokens, i + 1, values, issue)
    if (issue.expected === '=' && token && token.type !== 'EOF')
      return [add('Insert =', from, (previous?.span.end.offset === from ? ' ' : '') + '= ')]
    if (issue.found === '' && ['}', ']', ')', 'RightParen', 'RightAngle', 'LeftParen'].includes(issue.expected)) {
      missingClosers ??= walkPairs(source, tokens).reverse().map(j => closers.get(tokens[j].type)).join('')
      if (!missingClosers) return []
      const at = tokens.at(-2).span.end.offset
      return [add('Close with ' + missingClosers, at, missingClosers)]
    }
    if (issue.expected === "',' or newline" && previous) {
      if (['RightBrace', 'RightBracket', 'RightParen'].includes(token.type))
        return ['}', ']', ')'].filter(c => c !== token.value).map(c => fix('Replace ' + token.value + ' with ' + c, from, to, c))
      if (token.type === 'Semicolon') {
        const next = tokens[i + 1]
        if (next?.type !== 'EOF' && next?.span.start.line === issue.span.end.line)
          return [fix('Replace semicolon with comma', from, to, ',')]
        return [fix('Remove semicolon', from, to, '')]
      }
      const at = previous.span.end.offset
      return [add('Insert comma', at, at === from ? ', ' : ',')]
    }
    if (issue.expected !== 'value') return []
    if (token?.type === 'Equals' && previous?.type === 'Equals') return [fix('Remove extra =', from, to, '')]
    if (token?.type !== 'Identifier') return []
    const word = token.value
    const options = []
    if (/^(true|false|on|off|yes|no)$/i.test(word))
      options.push(fix('Use ' + word.toLowerCase(), from, to, word.toLowerCase()))
    if (previous?.type === 'Equals' && tokens[i - 2]?.value === 'mode' && tokens[i - 3]?.type === 'Colon')
      options.push(fix('Use |' + word + '|', from, to, '|' + word + '|'))
    options.push(fix('Quote as a string', from, to, JSON.stringify(word)))
    return options
  })
}

// One insertion, deletion, substitution or adjacent transposition.
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false
  let i = 0
  while (a[i] === b[i]) i++
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i)
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1)
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
}

function referenceFixes({ missing, from, to }, references) {
  // Keep the menu and the number of validation compiles bounded. With
  // many equally plausible names, let normal path completion handle it.
  const paths = new Set()
  for (const item of references) {
    if (item.header || item.to > from || !near(missing, item.path)) continue
    paths.add(item.path)
    if (paths.size > 5) return []
  }
  return [...paths].map(path => fix('Use reference ' + path, from, to, path))
}

// A fix must remove this exact diagnostic without introducing another one.
// Match remaining problems at their shifted offsets, including nested errors.
export function verifiedFixes(source, analysis, index) {
  const { diagnostics, fixCandidates, references } = analysis
  const candidates = fixCandidates[index] ?? []
  const choices = candidates[0]?.missing ? referenceFixes(candidates[0], references) : candidates
  return choices.filter(({ from, to, insert }) => {
    const next = source.slice(0, from) + insert + source.slice(to)
    const { errors, warnings } = compile(next, { ...grammar, recovery: true, emitAnnotations: false })
    if (errors.length + warnings.length >= diagnostics.length) return false
    const remaining = new Set()
    diagnostics.forEach((d, i) => {
      if (i === index) return
      const offset = d.from < to ? d.from : d.from + insert.length - (to - from)
      remaining.add(d.source + '/' + offset)
    })
    return [...errors, ...warnings].every(e => remaining.delete(e.code + '/' + e.span?.start.offset))
  })
}
