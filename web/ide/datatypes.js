import { local } from './grammar.js'

// Each entry supplies the hint, the default template value and any alternatives.
// Only include datatypes that can follow a binding key here. Nodes own their tag.
export const types = new Map()
function add(names, description, ...values) {
  for (const name of names.split(' ')) types.set(name, [description, ...values])
}

add('string', 'Text enclosed in quotes.', '"Aurora"')
add('prose', 'Start prose with > followed immediately by a backtick. Shared indentation and blank outer lines are removed.', '>`\n  Map the lunar surface.\n`')
if (!local) types.set('trimtick', types.get('prose'))
add('boolean bool', 'A truth value, either true or false.', 'true', 'false')
add('toggle', 'A switch expressed as on or off, or yes or no.', 'on', 'off', 'yes', 'no')
add('null', 'Use ! and a reserved sentinel or a quoted reason for a missing value.',
  '!none', '!notSet', '!notApplicable', '!tombstone', '!"postponed"')
add('symbol', 'Enclose a symbolic name in vertical bars.', '|ready|')

add('number n', 'A number, optionally with a fraction or exponent.', '3.14')
add('int', 'A signed integer.', '42')
add('uint', 'An unsigned integer.', '42')
for (const bits of [8, 16, 32, 64]) {
  add('int' + bits, 'A signed ' + bits + '-bit integer.', '42')
  add('uint' + bits, 'An unsigned ' + bits + '-bit integer.', '42')
}
add('float', 'A floating-point number.', '3.14')
add('float32', 'A 32-bit floating-point number.', '3.14')
add('float64', 'A 64-bit floating-point number.', '3.14')
add('infinity', 'An infinite numeric value.', 'Infinity')
add('nan', 'Use NaN for an undefined numeric result.', 'NaN')

add('date', 'A calendar date in YYYY-MM-DD format.', '2026-09-24')
add('time', 'A time of day, optionally with a zone offset.', '09:30:00')
add('datetime', 'A date and time separated by T.', '2026-09-24T09:30:00Z')
add('wtc', 'Append & and a time zone name or local to a date and time.',
  '2026-09-24T09:30:00Z&Australia/Sydney', '2026-09-24T09:30:00&local')
add('sansa', 'Start a SANSA address at the root with $ or in the current context with ?.',
  '$.mission.name', '?.name')

add('hex', 'Prefix hexadecimal digits with #.', '#FF00AA')
add('radix', 'Prefix a radix literal with %.', '%101010')
add('decimal', 'A base-10 radix literal.', '%42')
for (const base of [2, 6, 8, 12, 16]) {
  add('radix' + base, 'A base-' + base + ' radix literal.', '%' + (42).toString(base).toUpperCase())
}
add('encoding embed inline', 'Prefix encoded data with &.', '&QXVyb3Jh')
add('base64', 'Prefix Base64 data with &.', '&SGVsbG8=')
add('sep kadot', 'Use ^ for a separated value such as a version number.', '^1.2.3')

add('object obj envelope o', 'Group named fields inside braces.', '{ id:int32 = 1 }')
add('list', 'Enclose an ordered list of values in brackets.', '[1, 2, 3]')
add('list<string>', 'Put each string on a separate line inside brackets.', '[\n  "alpha"\n  "beta"\n]')
add('list<number>', 'Put each number on a separate line inside brackets.', '[\n  1\n  2\n]')
add('tuple', 'Group ordered values inside parentheses.', '(10, 20)')
add('triple', 'A tuple with three values.', '(10, 20, 30)')

export const node = ['node', 'Declare a node on its tag and put children inside parentheses.', '<scene:node("Aurora")>']
