import { addBindingHovers } from './hover-index.js'
import { formatReferenceTargetPath, indexReferenceOrder } from '@altopelago/aeon-aes'

// Metadata bindings live inside their owner's event. Keep the authored key
// offsets for those values, including members of objects inside metadata.
export function metadataBindings(events) {
  const entries = new Map()
  function binding(entry) {
    entries.set(entry.value, entry)
    attributes(entry)
    visit(entry.value)
  }
  function attributes(node) {
    for (const entry of node.annotations?.values() ?? []) binding(entry)
    for (const block of node.attributes ?? []) {
      for (const entry of block.entries.values()) binding(entry)
    }
  }
  function visit(value) {
    attributes(value)
    if (value.type === 'TypedValue') visit(value.value)
    for (const child of value.bindings ?? []) binding(child)
    for (const child of value.elements ?? value.children ?? []) visit(child)
  }
  for (const event of events) {
    attributes(event)
    attributes(event.value)
  }
  return entries
}

// Use the compiler's exact structural paths. The outline collapses list
// indices and completion recovery may include speculative bindings.
export function navigationIndex(events, tokens, errors, crumbs) {
  if (!events.length) return { navigation: [], hovers: [] }
  const { targets, claims } = indexReferenceOrder(events)
  const metadata = metadataBindings(events)
  const tokenAt = new Map()
  tokens.forEach((token, i) => tokenAt.set(token.span.start.offset, i))
  const groups = new Map()
  const hits = [], hovers = []
  for (const [path, { eventIndex, value }] of targets) {
    const event = events[eventIndex]
    const binding = value === event.value ? event : metadata.get(value)
    const indexed = !binding || (binding === event && event.path.segments.at(-1)?.type === 'index')
    const from = binding?.span.start.offset ?? value.span.start.offset
    const token = tokens[tokenAt.get(from)]
    if (!token || token.type === 'EOF') continue
    const key = !indexed && token.type === 'LeftAngle' ? tokens[tokenAt.get(from) + 1] : token
    const definition = { from: key.span.start.offset, to: key.span.end.offset }
    const group = { path, definition, references: [] }
    const datatype = binding?.datatype
    addBindingHovers(hovers, tokens, tokenAt, group, value, datatype?.name ?? datatype, !indexed)
    crumbs.add(path, binding, value, tokenAt.get(from), group.value.declaredType ?? group.value.type)
    groups.set(path, group)
    // An anonymous slot containing ~x is primarily a use of x.
    if (!indexed || !['Tilde', 'TildeArrow'].includes(token.type)) hits.push({ ...definition, group })
  }

  // Header fields have source locations but are outside the reference namespace.
  for (const event of events) {
    if (event.sourcePlane !== 'header') continue
    const from = event.span.start.offset
    const start = tokenAt.get(from)
    if (start === undefined) continue
    const key = tokens[start].type === 'Colon' ? tokens[start + 1] : tokens[start]
    const group = { path: ':' + event.key, definition: { from, to: key.span.end.offset }, references: [] }
    addBindingHovers(hovers, tokens, tokenAt, group, event.value, event.datatype, true)
    crumbs.add(group.path, event, event.value, start, event.datatype ?? group.value.type)
  }

  const invalid = new Set(errors.map(e => e.span?.start.offset))
  for (const { reference, header, ordinal } of claims) {
    const from = reference.span.start.offset, to = reference.span.end.offset
    if (header || invalid.has(from)) continue
    const path = formatReferenceTargetPath(reference.path)
    const group = groups.get(path)
    if (!group || targets.get(path).ordinal >= ordinal) continue
    const kind = reference.type === 'CloneReference' ? 'clone' : 'pointer'
    const parts = []
    // Interleaved comments are absent from the token stream. Leave every
    // gap alone while retaining one logical result for the whole expression.
    for (let i = tokenAt.get(from); i < tokens.length; i++) {
      const span = tokens[i].span
      if (span.start.offset >= to || span.end.offset > to) break
      const last = parts.at(-1)
      if (last?.to === span.start.offset) last.to = span.end.offset
      else parts.push({ from: span.start.offset, to: span.end.offset })
    }
    if (!parts.length) continue
    group.references.push({ from, to, kind, parts })
    for (const part of parts) {
      const hit = { ...part, group, kind }
      hits.push(hit)
      hovers.push(hit)
    }
  }
  for (const group of groups.values()) group.references.sort((a, b) => a.from - b.from)
  const byStart = (a, b) => a.from - b.from
  return { navigation: hits.sort(byStart), hovers: hovers.sort(byStart) }
}
