import { StateEffect, StateField } from '@codemirror/state'
import { activateHover, closeHoverTooltip, EditorView, hoverTooltip, keymap } from '@codemirror/view'
import { types } from './datatypes.js'
import { hitAt, location } from './navigation.js'

export const setHovers = StateEffect.define()
const hoverIndex = StateField.define({
  create: () => [],
  update(hits, tr) {
    if (tr.docChanged) return []
    return tr.effects.find(e => e.is(setHovers))?.value ?? hits
  }
})

function preview(state, { type, from, to, size }) {
  if (size !== undefined) {
    const unit = type === 'object' ? 'field' : type === 'node' ? 'child' : 'item'
    return size + ' ' + (size === 1 ? unit : unit === 'child' ? 'children' : unit + 's')
  }
  const end = Math.min(from + 160, to)
  const text = state.sliceDoc(from, end)
  return end === to ? text : text.replace(/[\uD800-\uDBFF]$/, '') + '…'
}

// Mouse positions distinguish the two sides of a character boundary.
// Keyboard and API lookups also accept a caret just after a token.
export function getHover(state, pos = state.selection.main.head, side = 0) {
  const offset = side < 0 ? pos - 1 : pos
  const hit = hitAt(state.field(hoverIndex), offset)
  if (!hit || (side && offset === hit.to)) return null
  const { from, to, kind, group } = hit
  const { path, value, references, definition } = group
  const type = value.declaredType ?? value.type
  return {
    from, to, kind, path, type, declared: !!value.declaredType, literalType: value.type,
    preview: preview(state, value), description: types.get(type)?.[0],
    definition: location(state, definition),
    referenceCount: references.length
  }
}

function lines(info) {
  const { path, type, declared, kind, referenceCount, definition } = info
  const title = kind === 'clone' ? 'Clone of ' + path : kind === 'pointer' ? 'Pointer to ' + path : path
  const detail = (declared ? 'Declared ' : 'Inferred ') + type
  const count = referenceCount + (referenceCount === 1 ? ' reference' : ' references')
  return [title, detail, info.preview, info.description,
    'Defined at ' + definition.line + ':' + definition.column + ' · ' + count]
}

function card(view, info) {
  const doc = view.dom.ownerDocument
  const dom = doc.createElement('div')
  dom.className = 'aeon-hover'
  const [title, detail, value, description, footer] = lines(info)
  function add(parent, tag, text) {
    const element = doc.createElement(tag)
    element.textContent = text
    parent.append(element)
    return element
  }
  const heading = doc.createElement('div')
  dom.append(heading)
  add(heading, 'b', title)
  add(heading, 'span', detail)
  add(dom, 'code', value)
  if (description) add(dom, 'div', description)
  add(dom, 'div', footer)
  return { dom }
}

const tooltip = hoverTooltip((view, pos, side) => {
  const info = getHover(view.state, pos, side)
  if (!info) return null
  const line = view.state.doc.lineAt(pos)
  return {
    pos: Math.max(line.from, info.from), end: Math.min(line.to, info.to), above: true,
    create: view => card(view, info)
  }
}, {
  hideOnChange: true, hoverTime: 350,
  hideOn: tr => tr.effects.some(effect => effect.is(setHovers))
})

function showHover(view) {
  const pos = view.state.selection.main.head
  const info = getHover(view.state, pos)
  if (!info) return false
  activateHover(view, pos, pos === info.to ? -1 : 1, { tooltip })
  view.dispatch({ effects: EditorView.announce.of(lines(info).filter(Boolean).join('. ')) })
  return true
}

export function hoverExtensions(enabled) {
  if (!enabled) return hoverIndex
  return [hoverIndex, tooltip, keymap.of([
    { key: 'Shift-F1', run: showHover },
    { key: 'Escape', run(view) {
      if (!view.state.field(tooltip.active).length) return false
      view.dispatch({ effects: closeHoverTooltip(tooltip) })
      return true
    } }
  ])]
}
