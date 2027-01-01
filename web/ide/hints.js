import { insertCompletionText, pickedCompletion } from '@codemirror/autocomplete'
import { local } from './grammar.js'
import { node, types } from './datatypes.js'

export { types }

const prose = types.get('prose')

const headers = [
  ['aeon', 'aeon = {\n  profile = "aeon.gp.profile.v1"\n}'],
  ['profile', 'profile = "aeon.gp.profile.v1"'],
  ['mode', 'mode = |strict|']
]

export function hint(line, symbol) {
  if (local && (symbol?.type === 'prose' || /=\s*>`/.test(line)))
    return ['Prose', prose[0], 'brief:prose = ' + prose[1]]
  if (local && (symbol?.header || /^\s*:/.test(line)))
    return ['Document header', 'Place header fields before the body. Use :aeon to group them or prefix individual fields with a colon.', ':' + headers[0][1]]
  if (/^\s*\/\//.test(line)) return ['Line comment', 'Use two slashes for a note that runs to the end of the line.', '// A short note']
  if (/=\s*~/.test(line)) return ['Reference', 'Use ~ to copy a value or ~> to point to it. Choose a path from an earlier binding.', 'copy = ~mission.name']
  if (/^\s*<[\w-]+:node\b/.test(line)) return node
  const type = line.match(/^\s*[\w-]+:([\w<>]+)/)?.[1]
  if (types.has(type)) {
    const [description, example] = types.get(type)
    return [type, description, 'value:' + type + ' = ' + example]
  }
  if (/=\s*\{/.test(line)) return ['Object', 'Group fields in braces. Each field can have its own type.', 'crew = {\n  size:int32 = 4\n}']
  return ['Typed bindings', 'Add a colon after a key to declare its type. The compiler checks the assigned value.', 'name:string = "Aurora"']
}

export const referencePattern = /~>?([\w.-]*)$/

export function suggestions(before, analysis, explicit, position) {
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
  const header = local && before.match(/^\s*:([\w-]*)$/)
  if (header) return {
    prefix: header[1],
    options: headers.map(([label, apply]) => ({ label, apply, detail: 'header', type: 'snippet' }))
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
    const apply = end > position ? (view, option, from) => {
      view.dispatch({
        ...insertCompletionText(view.state, option.label, from, end),
        annotations: pickedCompletion.of(option)
      })
    } : undefined
    return {
      prefix: ref[1],
      options: analysis.references.filter(s => !s.header && s.to <= start)
        .map(s => ({ label: s.path, type: 'variable', detail: s.type, apply }))
    }
  }
  const tag = before.match(/<[\w-]+:([\w]*)$/)
  if (tag) return {
    prefix: tag[1],
    options: [{ label: node[0], type: 'type', info: node[1], detail: node[2] }]
  }
  const typed = before.match(/:([\w<>]*)$/)
  if (typed) return {
    prefix: typed[1],
    options: [...types].map(([label, [info, detail]]) => ({ label, type: 'type', info, detail }))
  }
  const equals = before.lastIndexOf('=')
  const value = equals < 0 ? null : before.slice(equals + 1).match(/^\s*([!$?&#%|^]?[\w-]*)$/)
  if (value) {
    const type = before.slice(0, equals).trimEnd().match(/:([\w<>]+)$/)?.[1]
    const choices = types.has(type) ? types.get(type).slice(1) : ['true', 'false', 'on', 'off']
    if (/^[^\w-]/.test(value[1]) && !choices.some(choice => choice.startsWith(value[1][0]))) return
    return { prefix: value[1], options: choices.map(label => ({ label, type: 'constant' })) }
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
