import { local } from './grammar.js'

export const types = new Map([
  ['string', ['Text enclosed in quotes.', '"Aurora"']],
  ['int32', ['A signed 32-bit integer.', '42']],
  ['number', ['A number, optionally with a fraction or exponent.', '3.14']],
  ['boolean', ['A truth value, either true or false.', 'true']],
  ['toggle', ['A switch, either on or off.', 'on']],
  ['date', ['A calendar date in YYYY-MM-DD format.', '2026-09-24']],
  ['time', ['A time of day, optionally with a zone offset.', '09:30:00']],
  ['datetime', ['A date and time separated by T.', '2026-09-24T09:30:00Z']],
  ['object', ['Group named fields inside braces.', '{ id = 1 }']],
  ['list<string>', ['Put each string on a separate line inside brackets.', '[\n  "alpha"\n  "beta"\n]']],
  ['list<number>', ['Put each number on a separate line inside brackets.', '[\n  1\n  2\n]']]
])

const prose = ['Start prose with > followed immediately by a backtick. Shared indentation and blank outer lines are removed.', '>`\n  Map the lunar surface.\n`']
if (local) types.set('prose', prose)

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
  if (/=\s*~/.test(line)) return ['Reference', 'Use ~ to copy a value or ~> to point to it. Type a key after the prefix to see matching paths.', 'copy = ~mission.name']
  const type = line.match(/^\s*[\w-]+:([\w<>]+)/)?.[1]
  if (types.has(type)) {
    const [description, example] = types.get(type)
    return [type, description, 'value:' + type + ' = ' + example]
  }
  if (/=\s*\{/.test(line)) return ['Object', 'Group fields in braces. Each field can have its own type.', 'crew = {\n  size:int32 = 4\n}']
  return ['Typed bindings', 'Add a colon after a key to declare its type. The compiler checks the assigned value.', 'name:string = "Aurora"']
}

export function suggestions(before, symbols, explicit) {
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
  if (local && /=\s*>$/.test(before)) return {
    prefix: '>', options: [{ label: prose[1], type: 'constant', detail: 'prose' }]
  }
  const ref = before.match(/~>?([\w.-]*)$/)
  if (ref) return {
    prefix: ref[1],
    options: symbols.filter(s => !s.header && /^[\w-]+(?:\.[\w-]+)*$/.test(s.path))
      .map(s => ({ label: s.path, type: 'variable', detail: s.type }))
  }
  const typed = before.match(/:([\w<>]*)$/)
  if (typed) return {
    prefix: typed[1],
    options: [...types].map(([label, [info, detail]]) => ({ label, type: 'type', info, detail }))
  }
  const equals = before.lastIndexOf('=')
  const value = equals < 0 ? null : before.slice(equals + 1).match(/^\s*([\w-]*)$/)
  if (value) {
    const type = before.slice(0, equals).trimEnd().match(/:([\w<>]+)$/)?.[1]
    const choices = type === 'toggle' ? ['on', 'off'] : type === 'boolean' ? ['true', 'false']
      : types.has(type) ? [types.get(type)[1]] : ['true', 'false', 'on', 'off']
    return { prefix: value[1], options: choices.map(label => ({ label, type: 'constant' })) }
  }
  if (explicit && /^\s*[\w-]*$/.test(before)) return {
    prefix: before.trimStart(),
    options: [...types].map(([label, [, example]]) => ({
      label, detail: 'binding', type: 'snippet', apply: 'value:' + label + ' = ' + example
    }))
  }
}
