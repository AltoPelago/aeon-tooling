import { isolateHistory } from '@codemirror/commands'
import { StateEffect, StateField } from '@codemirror/state'
import { keymap, showPanel } from '@codemirror/view'

const setMenu = StateEffect.define()
const menu = StateField.define({
  create: () => null,
  update(value, tr) {
    if (tr.docChanged) return null
    for (const effect of tr.effects) if (effect.is(setMenu)) return effect.value
    return value
  },
  provide: field => showPanel.from(field)
})

export function withoutQuickFixes(state) {
  return state.field(menu, false) ? state.update({ effects: setMenu.of(null) }).state : state
}

function nearest(doc, pos, diagnostics) {
  if (typeof pos === 'object') return diagnostics.includes(pos) ? pos : null
  if (!Number.isInteger(pos) || pos < 0 || pos > doc.length) return null
  const line = doc.lineAt(pos)
  let best, distance = Infinity
  for (const d of diagnostics) {
    if (!d.hasQuickFix) continue
    const onDiagnostic = d.from <= line.to && d.to >= line.from
    const onEdit = d.quickFixFrom >= line.from && d.quickFixFrom <= line.to
    if (!onDiagnostic && !onEdit) continue
    const gap = onDiagnostic ? Math.max(d.from - pos, pos - d.to, 0) : Math.abs(d.quickFixFrom - pos)
    if (gap < distance || (gap === distance && d.to - d.from < best.to - best.from)) {
      best = d
      distance = gap
    }
  }
  return best
}

function close(view) {
  if (!view.state.field(menu)) return false
  view.dispatch({ effects: setMenu.of(null) })
  view.focus()
  return true
}

function panel(view, fixes, apply) {
  const doc = view.dom.ownerDocument
  const dom = doc.createElement('section')
  dom.className = 'aeon-fixes'
  dom.setAttribute('aria-label', 'Quick fixes')
  const heading = doc.createElement('div')
  heading.textContent = fixes.length ? 'Quick fixes' : 'No verified quick fixes here'
  const dismiss = doc.createElement('button')
  dismiss.type = 'button'
  dismiss.textContent = 'Close'
  dismiss.onclick = () => close(view)
  heading.append(dismiss)
  dom.append(heading)
  const buttons = fixes.map(fix => {
    const button = doc.createElement('button')
    button.type = 'button'
    button.textContent = fix.title
    button.onclick = () => {
      if (apply(view, fix)) view.focus()
    }
    dom.append(button)
    return button
  })
  dom.onkeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close(view)
    } else if (buttons.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      buttons[(buttons.indexOf(event.target) + delta + buttons.length) % buttons.length].focus()
    }
  }
  return { dom, mount: () => (buttons[0] ?? dismiss).focus({ preventScroll: true }) }
}

// Only the issuing instance can apply a verified edit, and only while the
// exact document revision that produced it is current.
export function quickFixController(worker, ready, onQuickFixes) {
  let issued = new WeakSet(), serial = 0, invocation = 0
  const requests = new Map()
  function reset() {
    issued = new WeakSet()
    invocation++
    for (const pending of requests.values()) pending.resolve([])
    requests.clear()
  }
  function receive({ fixId, fixes }) {
    const pending = requests.get(fixId)
    if (!pending) return
    requests.delete(fixId)
    for (const fix of fixes) issued.add(Object.freeze(fix))
    pending.resolve(fixes)
  }
  async function get(view, pos = view.state.selection.main.head) {
    const revision = issued
    const diagnostics = await ready()
    if (revision !== issued || view.state.readOnly || !diagnostics) return []
    const diagnostic = nearest(view.state.doc, pos, diagnostics)
    if (!diagnostic?.hasQuickFix) return []
    const pending = Promise.withResolvers()
    requests.set(++serial, pending)
    worker.postMessage({ fixId: serial, index: diagnostics.indexOf(diagnostic) })
    return pending.promise
  }
  function apply(view, fix) {
    if (!issued.has(fix) || view.state.readOnly) return false
    const { from, to, insert } = fix
    view.dispatch({
      changes: { from, to, insert }, selection: { anchor: from + insert.length },
      annotations: isolateHistory.of('full'), userEvent: 'input.quickfix', scrollIntoView: true
    })
    return true
  }
  async function show(view, pos) {
    const id = ++invocation
    const fixes = await get(view, pos)
    if (id !== invocation) return
    if (onQuickFixes) onQuickFixes(fixes)
    else view.dispatch({ effects: setMenu.of(view => panel(view, fixes, apply)) })
  }
  function lint(diagnostics) {
    return diagnostics.map(d => d.hasQuickFix ? {
      ...d, actions: [{ name: 'Quick Fix…', apply: view => show(view, d) }]
    } : d)
  }
  return {
    reset, receive, get, apply, show, lint,
    extensions: [menu, keymap.of([
      { key: 'Mod-.', run(view) { show(view); return true } },
      { key: 'Escape', run: close }
    ])]
  }
}
