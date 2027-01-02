import { compile } from '@altopelago/aeon-core'
import { tokenize } from '@altopelago/aeon-lexer'
import { formatReferenceTargetPath, indexReferenceOrder } from '@altopelago/aeon-aes'
import { grammar } from './grammar.js'
import { metadataBindings } from './navigation-index.js'

const options = { ...grammar, emitAnnotations: false }
const fail = message => ({ ok: false, message })
const punctuation = new Set(['Dot', 'Dollar', 'At', 'LeftBracket', 'RightBracket'])

function range(token) {
  return { from: token.span.start.offset, to: token.span.end.offset, quote: token.quote }
}

// Match each parser step to one authored token. Keep punctuation, optional
// root markers, comments and whitespace outside the replacement ranges.
function stepsFor(reference, tokens, tokenAt) {
  const steps = []
  let path = '$'
  for (let i = tokenAt.get(reference.span.start.offset) + 1;
    tokens[i]?.span.start.offset < reference.span.end.offset; i++) {
    const token = tokens[i]
    if (punctuation.has(token.type)) continue
    const step = reference.path[steps.length]
    if (typeof step === 'number') {
      if (token.type !== 'Number' || Number(token.value) !== step) return null
    } else if (token.value !== (step?.key ?? step)) return null
    path += formatReferenceTargetPath([step]).slice(1)
    steps.push({ path, ...range(token), afterRoot: tokens[i - 1].type === 'Dollar' })
  }
  return steps.length === reference.path.length ? steps : null
}

function spelling(name, site, isUse) {
  const quoted = JSON.stringify(name)
  if (site.quote === "'") return "'" + quoted.slice(1, -1).replaceAll("'", "\\'") + "'"
  if (site.quote) return quoted
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return name
  return isUse && !site.afterRoot ? '[' + quoted + ']' : quoted
}

function targetOrdinals({ claims, targets }) {
  return claims.map(({ reference }) => targets.get(formatReferenceTargetPath(reference.path))?.ordinal)
}

// Called on demand in the analysis worker. Never plan a rewrite against
// completion placeholders or a compiler-recovered subset of the document.
export function planRename(source, pos, newName) {
  const original = compile(source, options)
  if (original.errors.length) return fail('Fix the document errors before renaming a binding.')
  const { tokens } = tokenize(source, grammar)
  const tokenAt = new Map()
  tokens.forEach((token, i) => tokenAt.set(token.span.start.offset, i))
  const order = indexReferenceOrder(original.events)
  const metadata = metadataBindings(original.events)
  const bindings = new Map()
  let selected
  for (const [path, { eventIndex, value }] of order.targets) {
    const event = original.events[eventIndex]
    const binding = value === event.value ? event : metadata.get(value)
    if (!binding || (binding === event && event.path.segments.at(-1)?.type === 'index')) continue
    const i = tokenAt.get(binding.span.start.offset)
    const token = tokens[i]?.type === 'LeftAngle' ? tokens[i + 1] : tokens[i]
    if (!token) continue
    const definition = range(token)
    const item = { name: token.value, path, definition, uses: [] }
    bindings.set(path, item)
    if (pos >= definition.from && pos <= definition.to) selected = item
  }

  for (const { reference, header } of order.claims) {
    if (header) continue
    const steps = stepsFor(reference, tokens, tokenAt)
    if (!steps) return fail('Could not identify every reference segment safely.')
    const inside = pos >= reference.span.start.offset && pos <= reference.span.end.offset
    const operator = tokens[tokenAt.get(reference.span.start.offset)]
    // On the operator or just after a closing bracket, use the final
    // target. Inside a path the named step under the caret takes priority.
    if (inside && (pos < operator.span.end.offset || pos === reference.span.end.offset))
      selected = bindings.get(steps.at(-1)?.path)
    for (const step of steps) {
      const item = bindings.get(step.path)
      if (!item) continue
      item.uses.push(step)
      if (inside && pos >= step.from && pos <= step.to) selected = item
    }
  }
  if (!selected) return fail('Place the cursor on a binding name or a named reference segment.')
  const { name, path, definition, uses } = selected
  const result = { ok: true, path, name, referenceCount: uses.length }
  if (newName === undefined) return result
  if (typeof newName !== 'string' || !newName.trim() || /[\x00-\x1f\x7f]/.test(newName))
    return fail('Enter a nonblank name without control characters.')
  // The compiler counts Unicode code points, not UTF-16 code units.
  if (newName.length > 2048 || Array.from(newName).length > 1024)
    return fail('Binding names cannot exceed 1024 code points.')
  if (name === newName) return { ...result, changes: [] }

  const suffix = formatReferenceTargetPath([name]).slice(1)
  if (!path.endsWith(suffix)) return fail('Could not identify the binding name safely.')
  const nextPath = path.slice(0, -suffix.length) + formatReferenceTargetPath([newName]).slice(1)
  if (order.targets.has(nextPath)) return fail('A binding with this name already exists here.')

  // Reuse identical spellings and bound the replacement text before joining it.
  const variants = new Map(), changes = []
  let remaining = 8 * 1024 * 1024
  for (const site of [definition, ...uses]) {
    const variant = site.quote || (site === definition || site.afterRoot ? 'key' : 'member')
    if (!variants.has(variant)) variants.set(variant, spelling(newName, site, site !== definition))
    const insert = variants.get(variant)
    remaining -= insert.length
    if (remaining < 0) return fail('Rename would insert too much text in one edit.')
    changes.push({ from: site.from, to: site.to, insert })
  }
  changes.sort((a, b) => a.from - b.from)
  const parts = []
  let end = 0
  for (const change of changes) {
    if (change.from < end) return fail('Overlapping reference ranges prevent a safe rename.')
    parts.push(source.slice(end, change.from), change.insert)
    end = change.to
  }
  parts.push(source.slice(end))
  const updated = compile(parts.join(''), options)
  if (updated.errors.length) return fail(updated.errors[0].message)
  const next = indexReferenceOrder(updated.events)
  const before = targetOrdinals(order), after = targetOrdinals(next)
  if (next.targets.get(nextPath)?.ordinal !== order.targets.get(path).ordinal ||
      next.targets.size !== order.targets.size || before.length !== after.length ||
      before.some((target, i) => target !== after[i])) {
    return fail('This rename would change which bindings the references point to.')
  }
  return { ...result, changes }
}
