import { inferredType, matchingTypes } from './value-types.js'
import { insertBracket, insertCompletionText, pickedCompletion, snippet } from '@codemirror/autocomplete'
import { sansaSuggestions } from './sansa.js'
import { local } from './grammar.js'
import { node, types } from './datatypes.js'

export { types }

const prose = types.get('prose')

const version = '^1.0'
const headers = [
  ['aeon', 'aeon = {\n  profile = "aeon.gp.profile.v1"\n}'],
  ['profile', 'profile = "aeon.gp.profile.v1"'],
  ['mode', 'mode = '],
  ['version', 'version = ' + version]
]

const modes = ['|transport|', '|custom|', '|strict|']

export function hint(line, symbol, index, lineStart) {
  if (local && (symbol?.type === 'prose' || /=\s*>`/.test(line)))
    return ['Prose', prose[0], 'brief:prose = ' + prose[1]]
  const header = local && (!index?.colons || index.colons.get(lineStart + line.indexOf(':')) === 'header')
  if (header && /^\s*:version\b/.test(line))
    return ['Document version', 'Prefix the version number with a caret.', ':version = ' + version]
  if (header && /^\s*:mode\s*=/.test(line))
    return ['Document mode', 'Choose how the compiler checks bindings. Available modes are ' + modes.join(', ') + '.', ':mode = |strict|']
  if (local && (symbol?.header || (header && /^\s*:/.test(line))))
    return ['Document header', 'Place header fields before the body. Use :aeon to group them or prefix individual fields with a colon.', ':' + headers[0][1]]
  if (/^\s*\/\//.test(line)) return ['Line comment', 'Use two slashes for a note that runs to the end of the line.', '// A short note']
  if (/=\s*~/.test(line)) return ['Reference', 'Use ~ to copy a value or ~> to point to it. Choose a path from an earlier binding.', 'copy = ~mission.name']
  if (/^\s*<[\w-]+:node\b/.test(line)) return node
  const type = line.match(/^\s*[\w-]*:([\w<>]+)/)?.[1]
  const base = inferredType(index, type, lineStart)
  if (base) {
    const [description, example] = types.get(base)
    return [type, description, 'value:' + type + ' = ' + example]
  }
  if (/=\s*\{/.test(line)) return ['Object', 'Group fields in braces. Each field can have its own type.', 'crew = {\n  size:int32 = 4\n}']
  return ['Typed bindings', 'Add a colon after a key to declare its type. The compiler checks the assigned value.', 'name:string = "Aurora"']
}

const datatypePattern = /:([\w<>]*)$/
export const referencePattern = /~>?([\w.-]*)$/

const emptyValues = {
  string: '""', symbol: '||', prose: '>``', trimtick: '>``',
  object: '{}', obj: '{}', envelope: '{}', o: '{}',
  list: '[]', 'list<string>': '[]', 'list<number>': '[]', tuple: '()', triple: '()'
}

// Insert delimiters through CodeMirror so typing the closer steps over it.
function pairedCompletion(lead, value, closeNode = false) {
  return (view, option, from, to) => {
    // Register a missing > through CodeMirror, then replace the temporary
    // opener with the requested content. Both closers support overtyping.
    const outer = closeNode && insertBracket(view.state, '<')
    const state = outer ? outer.state : view.state
    const intro = state.update({
      ...insertCompletionText(state, lead + value.slice(0, -2), from, outer ? to + 1 : to),
      annotations: pickedCompletion.of(option)
    })
    const pair = insertBracket(intro.state, value.at(-2))
    if (pair) view.dispatch(outer ? [outer, intro, pair] : [intro, pair])
    else snippet(lead + value.slice(0, -1) + '${}' + value.at(-1) + (closeNode ? '>' : ''))(view, option, from, to)
  }
}

function nodeActions(site) {
  const options = [
    { label: '@{}', detail: 'attributes', boost: 3 },
    { label: '()', detail: 'children', boost: 2 }
  ].slice(0, site.attributesOnly ? 1 : 2).map(option => ({
    ...option, type: 'snippet', nodeAction: true,
    apply: pairedCompletion('', option.label, site.close === null)
  }))
  if (!site.attributesOnly) options.push({
    label: '>', detail: 'close node', type: 'keyword', nodeAction: true,
    apply: site.close == null ? '>' : (view, option) => view.dispatch({
      selection: { anchor: site.close }, scrollIntoView: true,
      annotations: pickedCompletion.of(option), userEvent: 'input.complete'
    })
  })
  return { prefix: '', options }
}

function assignments(type, spaced, name, analysis, offset) {
  const lead = spaced ? '= ' : ' = '
  const empty = emptyValues[type]
  const examples = types.get(type).slice(1)
  // Offer each distinct literal prefix once. Keep the full examples for
  // the next completion, including both SANSA address forms.
  const sigils = new Set(examples.map(value => value[0]).filter(char => '!$?&#%^'.includes(char)))
  const values = empty ? [empty] : sigils.size ? [...sigils] : examples
  const options = values.map(value => ({
    label: '= ' + value, type: 'snippet', boost: value === '$' ? 30 : 20,
    continueCompletion: sigils.has(value),
    apply: empty ? pairedCompletion(lead, value)
      : sigils.has(value) ? snippet(lead + value + '${}')
      : snippet(lead + '${1:' + value + '}')
  }))
  // An exact match may still be the start of a longer type, e.g. int32.
  if (!spaced) {
    for (const option of typeOptions(analysis, offset, offset, true)) {
      if (option.label !== name && option.label.startsWith(name))
        options.push({ ...option, apply: option.label.slice(name.length) })
    }
  }
  return { prefix: '', options }
}

function replaceThrough(text, end, start) {
  return (view, option, from) => view.dispatch({
    ...insertCompletionText(view.state, text ?? option.label, start ?? from, end),
    annotations: pickedCompletion.of(option)
  })
}

export function typeOptions(analysis, offset, position, startAssignment = false) {
  const { labels, start, end } = matchingTypes(analysis.valueTypes, offset)
  return labels.map(label => {
    const base = inferredType(analysis.valueTypes, label, offset)
    const [info, detail] = types.get(label) ?? [
      base ? types.get(base)[0] : 'Custom datatype used in this document.',
      base ? 'custom · ' + base : 'custom'
    ]
    return {
      label, type: 'type', info, detail, boost: types.has(label) ? 0 : -1,
      continueCompletion: end == null && startAssignment && !!base,
      apply: end > position ? replaceThrough(label, end, start) : undefined
    }
  })
}

export function suggestions(before, analysis, explicit, position, after = '') {
  // Avoid offering completions in a quoted value or after an inline comment.
  // Scan once. A failed quoted match must not retry every escaped delimiter.
  let quote = ''
  for (let i = 0; i < before.length; i++) {
    const char = before[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'" || char === '`') quote = char
    else if (char === '/' && before[i + 1] === '/') return
  }
  if (quote) return
  const address = sansaSuggestions(analysis.sansa, position, after)
  if (address) return address
  const colons = analysis.valueTypes?.colons
  const firstColon = position - before.length + before.indexOf(':')
  if (local && /^\s*:/.test(before) && (!colons || colons.get(firstColon) === 'header')) {
    const site = analysis.headers?.get(firstColon)
    const header = before.match(/^\s*:([\w-]*)$/)
    if (header) {
      const assigned = site?.assigned || /^\s*=/.test(after)
      return {
        prefix: header[1],
        options: headers.map(([label, template]) => {
          const text = assigned ? label : template
          return {
            label, detail: 'header', type: 'snippet',
            apply: site?.end > position ? replaceThrough(text, site.end) : text,
            continueCompletion: !assigned && label === 'mode'
          }
        })
      }
    }
    const versionValue = before.match(/^\s*:version\s*=\s*(\^?[\d.]*)$/)
    const mode = before.match(/^\s*:mode\s*=\s*(\|?\w*)$/)
    if (versionValue || mode) {
      if (site?.value?.start.offset > position) return
      const prefix = (versionValue || mode)[1]
      const closing = prefix.startsWith('|') && after.startsWith('|')
      const end = site?.value?.end.offset ?? (closing ? position + 1 : position)
      const values = mode ? modes : [version]
      return {
        prefix,
        options: values.map((label, i) => ({
          label, type: 'constant', boost: values.length - i,
          apply: end > position ? replaceThrough(label, end) : label
        }))
      }
    }
  }
  if (/=\s*>$/.test(before)) return {
    prefix: '>', options: [{ label: prose[1], type: 'constant', detail: 'prose' }]
  }
  const ref = before.match(referencePattern)
  if (ref) {
    const start = position - ref[0].length
    const end = analysis.ranges?.get(position - ref[1].length)
    if (end === undefined) return
    // CodeMirror filters through the cursor. Only extend the range over
    // the remaining path once the user accepts a suggestion.
    const apply = end > position ? replaceThrough(null, end) : undefined
    return {
      prefix: ref[1],
      options: analysis.references.filter(s => !s.header && s.to <= start)
        .map(s => ({ label: s.path, type: 'variable', detail: s.type, apply }))
    }
  }
  const nodeTag = analysis.nodeTags?.get(position)
  if (nodeTag) return nodeActions(nodeTag)
  const tag = colons
    ? colons.get(position - before.length + before.lastIndexOf(':')) === 'node' && before.match(/:([\w]*)$/)
    : before.match(/<[\w-]+:([\w]*)$/)
  if (tag) return {
    prefix: tag[1],
    options: [{ label: node[0], type: 'type', info: node[1], detail: node[2] }]
  }
  const trimmed = before.trimEnd()
  const typed = trimmed.match(datatypePattern)
  const spaced = before.length - trimmed.length
  const startAssignment = /^\s*(?:$|[,}\])]|\/\/)/.test(after)
  const site = analysis.valueTypes?.assignments.get(position - spaced)
  if (typed || site) {
    const name = site?.name ?? typed[1]
    const offset = site?.offset ?? position - spaced - name.length - 1
    if (colons && colons.get(offset) !== 'type') return
    const type = inferredType(analysis.valueTypes, name, offset)
    if (type && startAssignment && (!analysis.valueTypes || site))
      return assignments(type, spaced > 0, name, analysis, offset)
    if (typed && !spaced) return { prefix: typed[1], options: typeOptions(analysis, offset, position, startAssignment) }
  }
  const equals = before.lastIndexOf('=')
  const value = equals < 0 ? null : before.slice(equals + 1).match(/^\s*([!$?&#%|^]?[\w-]*)$/)
  if (value) {
    const annotation = before.slice(0, equals).trimEnd().match(/:([\w<>]+)$/)
    const binding = analysis.valueTypes?.values.get(position - before.length + equals)
    const type = binding ? inferredType(analysis.valueTypes, binding.name, binding.offset)
      : annotation && inferredType(analysis.valueTypes, annotation[1], position - before.length + annotation.index)
    if (value[1].startsWith('|') && after.startsWith('|')) return
    let choices = types.has(type) ? types.get(type).slice(1) : ['true', 'false', 'on', 'off']
    if (/^[^\w-]/.test(value[1])) choices = choices.filter(choice => choice.startsWith(value[1][0]))
    if (!choices.length) return
    return { prefix: value[1], options: choices.map(label => ({ label, type: 'constant', boost: label.startsWith('$') ? 10 : 0 })) }
  }
  if (explicit && /^\s*[\w-]*$/.test(before)) return {
    prefix: before.trimStart(),
    options: [
      ...[...types].map(([label, [, example]]) => ({
        label, detail: 'binding', type: 'snippet', apply: 'value:' + label + ' = ' + example
      })),
      { label: node[0], detail: 'tag', type: 'snippet', apply: node[2] }
    ]
  }
}
