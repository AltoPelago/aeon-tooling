import { countColumn, Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { completionStatus, pickedCompletion, snippet, startCompletion } from '@codemirror/autocomplete'

// Examples belong in the menu. Both typing and picking an inline format
// start with empty fields, with a second tab stop for a link label.
const inline = [
  ['[* bold]', 'Strong', '[* ${1}]'],
  ['[/ emphasis]', 'Emphasis', '[/ ${1}]'],
  ['[$ code]', 'Inline code', '[$ ${1}]'],
  ['[@ URL | label]', 'Link', '[@ ${1} | ${2}]']
]
const blocks = [
  ['# Heading', 'Heading', '# ${1}'],
  ['- Item', 'Bullet list', '- ${1}'],
  ['1. Item', 'Numbered list', '1. ${1}'],
  ['> Quote', 'Quote', '> ${1}'],
  ['---', 'Horizontal rule', '---']
]
const multiline = [
  ['``` … ```', 'Code block', '```\n${1}\n```'],
  ['| A | B |', 'Table', '| ${1} | ${2} |\n| --- | --- |\n| ${3} | ${4} |'],
  ['+++ … +++', 'Extension', '+++${1}\n${2}\n+++']
]

const v1 = { version: 'v1', mode: 'strict', budgets: { maxDocumentSize: 65536, maxInlineDepth: 32, maxNestingDepth: 32 } }

// Ask the parser whether an inline node would be semantic here. An escaped
// bracket, link target or raw code region must not start another markup menu.
function acceptsInline(parseAnd, before, after) {
  let marker = 'ndCursor'
  while (before.includes(marker) || after.includes(marker)) marker += marker
  const result = parseAnd(before + '[* ' + marker + ']' + after, v1)
  if (!result.ok) return false
  function contains(node) {
    if (node.type === 'strong' && node.children[0]?.value === marker) return true
    if (Array.isArray(node)) return node.some(contains)
    return ['children', 'items', 'header', 'rows'].some(key => node[key]?.some(contains))
  }
  return contains(result.document)
}

function commentBody(state, site, from) {
  const lines = state.sliceDoc(site.group?.from ?? site.from, from).split('\n')
  if (site.group) {
    for (let i = 1; i < lines.length; i++) lines[i] = lines[i].replace(/^[ \t]*\/\/#/, '')
  }
  // Strip the enclosing AEON comment margin, preserving relative indentation.
  const margin = lines.find(s => s.trim())?.match(/^ */)[0] ?? ''
  const body = lines.map(s => s.startsWith(margin) ? s.slice(margin.length) : s).join('\n').trimStart()
  return { body, previous: lines.at(-2) }
}

// Validate the same context as the menu, even when the second keystroke
// arrives before the worker or popup. Keep CodeMirror's paired ] in place.
function insertInline(view, pos, marker, site, parseAnd) {
  const menu = andSuggestions({ state: view.state, pos }, site, parseAnd)
  const option = menu?.options.find(o => o.label.startsWith('[' + marker))
  if (!option) return false
  option.apply(view, option, menu.from, menu.to)
  return true
}

// Keep source offsets for navigation. A backslash escapes the following
// character, so a literal pipe in a cell never becomes a column boundary.
function tableRow(state, from, to) {
  const source = state.sliceDoc(from, to)
  const text = source.trim()
  if (!text.startsWith('|') || text.startsWith('|~') || text.length < 2) return null
  from += source.length - source.trimStart().length
  const cells = []
  let start = 1
  for (let i = 1; i <= text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) { i++; continue }
    if (text[i] !== '|' && i !== text.length) continue
    if (i === text.length && start === i) break
    let left = start, right = i
    while (left < right && text[left] === ' ') left++
    while (right > left && text[right - 1] === ' ') right--
    cells.push({ offset: start, value: text.slice(left, right) })
    start = i + 1
  }
  return { from, to, text, cells, rule: cells.every(cell => cell.value === '---') }
}

function tableRows(state, site, line, current) {
  function collect(direction) {
    const rows = []
    for (let n = line.number + direction; n > 0 && n <= state.doc.lines; n += direction) {
      const other = state.doc.line(n)
      let from = Math.max(site.from, other.from), to = Math.min(site.to, other.to)
      if (site.line) {
        if (!site.group || other.to < site.group.from || other.from >= site.group.to) break
        from = other.from < site.group.from ? site.group.from : other.from + other.text.indexOf('//#') + 3
        to = other.to
      }
      if (from >= to) break
      const row = tableRow(state, from, to)
      if (!row || row.cells.length !== current.cells.length) break
      rows.push(row)
    }
    return rows
  }
  return [...collect(-1).reverse(), current, ...collect(1)]
}

function tableKey(view, site, start, end, parseAnd, key) {
  const { state } = view
  const line = state.doc.lineAt(start)
  if (end - site.from > v1.budgets.maxDocumentSize) return false
  const current = tableRow(state, start, end)
  if (!current) return false
  const head = state.selection.main.head
  const rows = tableRows(state, site, line, current)
  const index = rows.indexOf(current)
  const next = rows[index + 1]
  const header = next?.rule
  const structural = header || current.rule
  const { cells } = current
  const { body } = commentBody(state, site, end)
  // v1 needs at least one body row to recognize a table.
  const probe = body + (header ? '\n' + next.text : '') + (structural ? '\n|' + '  |'.repeat(cells.length) : '')
  const parsed = parseAnd(probe, v1)
  if (!parsed.ok) return false
  const block = parsed.document.children.at(-1)
  if (block?.type !== 'table' && block?.type !== 'paragraph') return false

  const active = cells.findLastIndex(cell => current.from + cell.offset <= head)
  const empty = row => row.cells.every(cell => !cell.value.trim())
  const previous = rows[index - 1]
  const above = previous?.rule ? rows[index - 2] : previous
  if (key === 'Backspace' || key === 'Delete') {
    // An empty data row takes priority over an empty column. Keep the
    // comment delimiters and any code sharing the first or last line.
    const target = key === 'Delete' ? next ?? above : above
    if (target && !structural && empty(current)) {
      let remove = { from: current.from, to: end }
      if (above && end === line.to) remove = { from: line.from - 1, to: end }
      else if (next && (start === line.from || (site.line && /^\s*\/\/#/.test(line.text)))) {
        remove = { from: line.from, to: line.to + 1 }
      }
      rows.splice(index, 1)
      return alignTable(view, rows, { target, column: Math.max(0, active), remove })
    }
    if (cells.length < 2 || active < 0 || head >= current.from + current.text.length ||
        cells[active].value.trim()) return false
    // Only the separator below the header can contain dashes. Never remove
    // a filled header or data cell just because the current cell is empty.
    if (rows.some((row, i) => !(i === 1 && row.rule) && row.cells[active].value.trim())) return false
    for (const row of rows) row.cells.splice(active, 1)
    // The next cell shifts into the deleted column's index.
    const column = key === 'Delete' ? Math.min(active, cells.length - 1) : Math.max(0, active - 1)
    return alignTable(view, rows, { target: current, column })
  }

  if (key === '|') {
    if (rows.length === 1 && !current.text.endsWith('|')) return false
    // Before the opening pipe, including its indentation, prepend a column.
    let column = 0
    if (active >= 0) {
      const left = state.sliceDoc(current.from + cells[active].offset, head)
      let slash = left.length
      while (slash && left[slash - 1] === '\\') slash--
      if ((left.length - slash) % 2) return false

      // Cell offsets exclude escaped pipes. Accept padding on either side of
      // a divider without splitting a value in the middle.
      const right = cells[active + 1]
      const boundary = right ? current.from + right.offset - 1 : end
      if (!left.length || (active === 0 && !left.trim() && head < boundary)) column = active
      else if (['', '|'].includes(state.sliceDoc(head, boundary).trim())) column = active + 1
      else if (!left.trim()) column = active
      else return false
    }
    for (const row of rows) row.cells.splice(column, 0, { value: row.rule ? '---' : '' })
    // A separator has no editable content. Start in its new header cell.
    const target = current.rule && index > 0 ? rows[index - 1] : current
    return alignTable(view, rows, { target, column })
  }

  let target = current, column = 0, append = false, exit = false
  const prepend = key === 'Shift-Enter' && !structural
  if (key === 'Shift-Enter') {
    // Keep the header and its separator together above every data row.
    if (header) target = next
    append = structural
  } else if (key === 'Enter') {
    exit = !structural && empty(current)
    if (header) target = next
    const first = rows[rows.indexOf(target) + 1]
    if (structural && first && empty(first)) target = first
    else append = !exit
  } else {
    if (active < 0) return false
    if (key === 'Shift-Tab') {
      if (active > 0 && !current.rule) column = active - 1
      else if (above) {
        target = above
        column = above.cells.length - 1
      }
    } else if (!current.rule && active + 1 < cells.length) column = active + 1
    else {
      if (header) target = next
      const below = rows[rows.indexOf(target) + 1]
      if (below) target = below
      else append = true
    }
  }

  const margin = state.sliceDoc(start, current.from)
  const indent = line.text.match(/^[ \t]*/)[0]
  const prefix = site.line ? indent + '//#' + margin : start === line.from ? margin : indent + margin
  return alignTable(view, rows, { target, column, append, prepend, exit, prefix })
}

function alignTable(view, rows, { target, column, append, prepend, exit, prefix, remove }) {
  const { state } = view
  // Format and move in one transaction so undo never leaves a half-aligned
  // table. Keep the exact v1 separator token and pad it like any other cell.
  let left = 0
  for (const row of rows) {
    row.indent = countColumn(state.sliceDoc(state.doc.lineAt(row.from).from, row.from), state.tabSize)
    left = Math.max(left, row.indent)
  }
  let position = left + 2
  const widths = target.cells.map((_, i) => {
    let width = 0
    for (const row of rows) {
      const cell = row.cells[i]
      // Tabs in cell content expand relative to their actual starting column.
      const base = cell.value.includes('\t') ? position % state.tabSize : 0
      cell.width = countColumn(' '.repeat(base) + cell.value, state.tabSize) - base
      width = Math.max(width, cell.width)
    }
    position += width + 3
    return width
  })
  // A single long value can multiply the output size across thousands of rows.
  let size = 0
  for (const row of rows) {
    size += left - row.indent + 1
    for (const [i, cell] of row.cells.entries())
      size += cell.value.length + widths[i] - cell.width + 3
  }
  if (append || prepend)
    size += position - left + prefix.length + Math.max(0, left - countColumn(prefix, state.tabSize))
  if (size > v1.budgets.maxDocumentSize) return false
  const changes = []
  let offset = 0
  for (const row of rows) {
    const padding = ' '.repeat(left - row.indent)
    let insert = padding + '|'
    row.cells.forEach((cell, i) => {
      if (row === target && i === column) offset = insert.length + 1
      insert += ' ' + cell.value + ' '.repeat(widths[i] - cell.width + 1) + '|'
    })
    if (row === target && exit) {
      insert = ''
      offset = 0
    } else if (row === target && (append || prepend)) {
      const blank = '|' + widths.map(width => ' '.repeat(width + 2) + '|').join('')
      const newline = '\n' + prefix + ' '.repeat(Math.max(0, left - countColumn(prefix, state.tabSize)))
      if (prepend) {
        offset = padding.length + 2
        insert = padding + blank + newline + insert.slice(padding.length)
      } else {
        offset = insert.length + newline.length + 2
        insert += newline + blank
      }
    }
    if (insert !== state.sliceDoc(row.from, row.to)) changes.push({ from: row.from, to: row.to, insert })
  }
  if (remove) changes.push(remove)
  const edits = state.changes(changes)
  const anchor = edits.mapPos(target.from, -1) + offset
  view.dispatch(state.update({ changes: edits, selection: { anchor }, scrollIntoView: true, userEvent: 'input' }))
  return true
}

function renumberFollowing(state, site, line, nextLine, ordinal, changes) {
  let remaining = v1.budgets.maxDocumentSize - changes[0].insert.length
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const other = state.doc.line(n)
    if (other.from >= (site.group?.to ?? site.to)) break
    if (!other.text.startsWith(nextLine)) break
    const text = other.text.slice(nextLine.length)
    // Indented continuation lines belong to the preceding item.
    if (text.startsWith('  ') && text.trim()) continue
    const digits = text.match(/^(\d+)\. /)?.[1]
    if (!digits) break
    const from = other.from + nextLine.length
    ordinal++
    const insert = String(ordinal)
    remaining -= insert.length
    if (remaining < 0) return false
    changes.push({ from, to: from + digits.length, insert })
  }
  return true
}

function blockKey(view, findDoc, parseAnd, key) {
  const { state } = view
  const { head, empty } = state.selection.main
  if (!empty || state.selection.ranges.length !== 1 || state.readOnly || view.composing ||
      (key !== '|' && key !== 'Shift-Enter' && completionStatus(state) === 'active')) return false
  const line = state.doc.lineAt(head)
  if (key === 'Backspace' && !/^[ \t]*(?:\||#\/|$)/.test(line.text.slice(head - line.from))) return false
  if (!/\||(?:[->]|\d\.) /.test(line.text)) return false
  const site = findDoc(state, head, head)
  if (!site || (site.group ?? site).to - (site.group ?? site).from > v1.budgets.maxDocumentSize) return false
  const start = Math.max(site.from, line.from)
  const end = Math.min(site.to, line.to)
  if (/^[ \t]*\|/.test(state.sliceDoc(start, end))) return tableKey(view, site, start, end, parseAnd, key)
  const above = key === 'Shift-Enter'
  if (!above && key !== 'Enter') return false
  const match = state.sliceDoc(start, above ? end : head).match(/^([ \t]*)([->]|(\d+)\.) /)
  if (!match) return false
  const [prefix, margin, marker, number] = match
  if (above && marker === '>') return false
  const content = start + prefix.length

  // Probe with content so empty markers work, while markers inside raw
  // code or extensions keep their ordinary Enter behavior.
  const expected = marker === '>' ? 'blockquote' : 'list'
  const { body } = commentBody(state, site, content)
  const result = parseAnd(body + 'item', v1)
  if (!result.ok || result.document.children.at(-1)?.type !== expected) return false

  const exit = !above && !state.sliceDoc(content, end).trim()
  const from = exit ? start + margin.length : above ? content : head
  const indent = line.text.match(/^[ \t]*/)[0]
  const nextLine = site.line ? indent + '//#' + margin
    : start === line.from ? margin : indent + margin
  // Both shortcuts insert the next marker. Shift-Enter keeps the original
  // marker and cursor above the text, while Enter splits at the cursor.
  const ordinal = number ? BigInt(number) + 1n : null
  const nextMarker = ordinal ? ordinal + '.' : marker
  const insert = exit ? '' : '\n' + nextLine + nextMarker + ' '
  if (insert.length > v1.budgets.maxDocumentSize) return false
  const changes = [{ from, to: exit ? end : from, insert }]
  if (ordinal && !exit && !renumberFollowing(state, site, line, nextLine, ordinal, changes)) return false
  view.dispatch(state.update({
    changes, selection: { anchor: above ? content : from + insert.length },
    scrollIntoView: true, userEvent: 'input'
  }))
  return true
}

export function andShortcuts(findDoc, parseAnd) {
  if (!parseAnd) return []
  let pending
  function input(view, from, to, text) {
    const { state } = view
    const { main, ranges } = state.selection
    if (view.composing || state.readOnly || ranges.length !== 1 ||
        main.from !== from || main.to !== to || to > state.doc.lineAt(from).to) return false

    if (main.empty) {
      if (text === '|') return blockKey(view, findDoc, parseAnd, text)
      if (!inline.some(([label]) => label[1] === text) || !from ||
          state.sliceDoc(from - 1, from) !== '[') return false
      const site = findDoc(state, from - 1, to)
      return !!site && insertInline(view, from, text, site, parseAnd)
    }
    if (pending && completionStatus(state)) {
      const option = pending.options.find(o => o.label[1] === text)
      if (option) {
        option.apply(view, option, from, to)
        return true
      }
    }
    if (text !== '[') return false
    const site = findDoc(state, from, to)
    const menu = site && selectionMenu(state, site, parseAnd)
    if (!menu || !startCompletion(view)) return false
    pending = menu
    return true
  }
  return [
    Prec.highest(EditorView.inputHandler.of(input)),
    // Align even while a table template still has active snippet fields.
    Prec.highest(keymap.of(['Tab', 'Shift-Tab', 'Backspace', 'Delete', 'Shift-Enter'].map(key => ({
      key, run: view => blockKey(view, findDoc, parseAnd, key)
    })))),
    Prec.high(keymap.of([{ key: 'Enter', run: view => blockKey(view, findDoc, parseAnd, 'Enter') }])),
    EditorView.updateListener.of(update => {
      if (pending && (update.docChanged || update.selectionSet || !completionStatus(update.state))) pending = undefined
    })
  ]
}

function selectionMenu(state, site, parseAnd) {
  const { from, to } = state.selection.main
  if (!parseAnd || state.selection.ranges.length !== 1 || from === to ||
      from < site.from || to > site.to || to - (site.group?.from ?? site.from) > v1.budgets.maxDocumentSize) return null
  const line = state.doc.lineAt(from)
  if (to > line.to) return null
  const { body } = commentBody(state, site, from)
  if (!acceptsInline(parseAnd, body, state.sliceDoc(to, Math.min(line.to, site.to)))) return null

  const options = inline.map(([label, detail]) => ({
    label, detail: '&ND v1 · ' + detail, type: 'snippet',
    apply(view, option, from, to) {
      const url = 'https://example.com'
      const link = label.startsWith('[@')
      const prefix = label.slice(0, 2) + ' ' + (link ? url + ' | ' : '')
      const insert = prefix + view.state.sliceDoc(from, to) + ']'
      view.dispatch(view.state.update({
        changes: { from, to, insert },
        selection: link ? { anchor: from + 3, head: from + 3 + url.length } : { anchor: from + insert.length },
        annotations: pickedCompletion.of(option), userEvent: 'input.complete'
      }))
    }
  }))
  return { from, to, filter: false, options }
}

export function andSuggestions(context, site, parseAnd) {
  const { state, pos, explicit } = context
  if (!state.selection.main.empty) return explicit ? selectionMenu(state, site, parseAnd) : null
  // Bound the amount of comment text parsed on the editor thread.
  if (pos - (site.group?.from ?? site.from) > v1.budgets.maxDocumentSize) return null
  const line = state.doc.lineAt(pos)
  const left = state.sliceDoc(Math.max(site.from, line.from), pos)
  const right = state.sliceDoc(pos, Math.min(site.to, line.to))
  const opener = left.match(/\[[*/$@]?$/)?.[0]
  const starter = left.trimStart()
  const block = /^(?:#{1,6}|-{1,3}|>|1\.?|\+{1,3}|`{1,3}|\|)?$/.test(starter)
  if (!opener && !block && !explicit) return null
  const prefix = opener ?? (block ? starter : '')
  const from = pos - prefix.length
  const paired = opener && right.startsWith(']')
  const { body, previous } = commentBody(state, site, from)
  const atBoundary = block && (!body || !previous?.trim())
  const suffix = right.slice(paired ? 1 : 0)
  if (!acceptsInline(parseAnd, body, suffix)) return null
  const choices = !prefix || opener ? [...inline] : []
  if (atBoundary && !right.trim()) {
    if (prefix.startsWith('#')) choices.push([prefix + ' Heading', 'Heading', prefix + ' ${1}'])
    else choices.push(...blocks)
    if (!site.line) choices.push(...multiline)
  }
  const gap = from === site.from ? ' ' : ''
  const options = []
  for (const [label, detail, template] of choices) {
    if (!label.startsWith(prefix)) continue
    const insert = paired ? template.slice(0, -1) : template
    options.push({ label, detail: '&ND v1 · ' + detail, type: 'snippet', apply: snippet(gap + insert) })
  }
  return options.length ? { from, to: pos, filter: false, options } : null
}
