import { persist } from './persistence.js'
import { foldState } from '@codemirror/language'
import { DocumentTabs } from './tabs.js'
import { downloadName, renameFile } from './filename.js'
import { editorSetup, setFolds, setPairs } from './editor-setup.js'
import { EditorView, Decoration, keymap } from '@codemirror/view'
import { EditorState, StateField, StateEffect } from '@codemirror/state'
import { autocompletion, startCompletion } from '@codemirror/autocomplete'
import { aeonPairs, attributes, indentation } from './indentation.js'
import { setDiagnostics, lintGutter } from '@codemirror/lint'
import { createIcons, Plus, FolderOpen, Download, FileCode2, Sparkles, PanelRight,
  ChevronDown, ListTree, Lightbulb, CircleCheck, CircleAlert, TriangleAlert, Pencil, X } from 'lucide'
import { local } from './grammar.js'
import { example, documentExample } from './example.js'
import { hint, suggestions, typeOptions, referencePattern, datatypePattern } from './hints.js'

const $ = selector => document.querySelector(selector)
const icons = { Plus, FolderOpen, Download, FileCode2, Sparkles, PanelRight,
  ChevronDown, ListTree, Lightbulb, CircleCheck, CircleAlert, TriangleAlert, Pencil, X }
const refreshIcons = (root = document) => createIcons({ root, icons, attrs: { width: 17, height: 17 } })
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
let storage, restoring = false
function save() { if (!restoring) storage?.changed() }
let revision = 0, timer, symbols = [], pendingAnalysis, currentTypes
const paint = StateEffect.define()
const colors = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    const effect = tr.effects.find(e => e.is(paint))
    return effect ? Decoration.set(effect.value.map(([from, to, name]) =>
      Decoration.mark({ class: name }).range(from, to))) : value.map(tr.changes)
  },
  provide: field => EditorView.decorations.from(field)
})

async function complete(context) {
  const line = context.state.doc.lineAt(context.pos)
  const before = line.text.slice(0, context.pos - line.from)
  if (/^\s*\/\//.test(before)) return null
  // Prose, reference paths and assignment sites must match the current edit.
  const reference = referencePattern.test(before)
  let analysis = {}
  if (local || context.explicit || reference || /[$?]|:[\w<>]+\s*=/.test(before) || datatypePattern.test(before.trimEnd())) {
    context.addEventListener('abort', () => {}, { onDocChange: true })
    analysis = await pendingAnalysis.promise
    if (context.aborted || view.state.doc !== context.state.doc) return null
  }
  if (local && symbols.some(s => s.type === 'prose' && s.from < line.from && context.pos < s.to)) return null
  // A manual request on an existing key edits its type without replacing the value.
  const binding = line.text.match(/^(\s*[\w-]+)(:[\w<>]*)?\s*=/)
  if (context.explicit && binding && before.length <= binding[1].length) {
    const from = line.from + binding[1].length
    return {
      from: context.pos,
      options: typeOptions(analysis, from, from).map(option => ({
        ...option,
        apply(view) {
          const insert = ':' + option.label
          view.dispatch({
            changes: { from, to: from + (binding[2]?.length ?? 0), insert },
            selection: { anchor: from + insert.length }
          })
        }
      }))
    }
  }
  const result = suggestions(before, analysis, context.explicit, context.pos, line.text.slice(before.length))
  if (!result?.options.length) return null
  return { from: context.pos - result.prefix.length, options: result.options }
}

function updateCursor(state) {
  const pos = state.selection.main.head
  const line = state.doc.lineAt(pos)
  $('#position').textContent = 'Ln ' + line.number + ', Col ' + (pos - line.from + 1)
  const active = symbols.findLastIndex(s => s.from <= pos && pos <= s.to)
  const [title, text, example] = hint(line.text, symbols[active], currentTypes, line.from)
  $('#hint h3').textContent = title
  $('#hint p').textContent = text
  $('#hint pre').textContent = example
  const outline = $('#outline')
  outline.querySelector('.active')?.classList.remove('active')
  outline.children[active]?.classList.add('active')
}

function check(state) {
  clearTimeout(timer)
  pendingAnalysis?.resolve({ references: [] })
  currentTypes = undefined
  pendingAnalysis = Promise.withResolvers()
  revision++
  tabs.active.dirty.hidden = state.doc.eq(tabs.active.original)
  $('#status').textContent = 'Checking…'
  $('#results').textContent = 'Checking document…'
  $('#count').textContent = '…'
  $('#outline').inert = true
  timer = setTimeout(() => worker.postMessage({ revision, source: state.doc.toString() }), 140)
}

const extensions = [
  editorSetup, colors, lintGutter(), aeonPairs, attributes, indentation,
  EditorView.contentAttributes.of({ 'aria-label': 'AEON source', spellcheck: 'false' }),
  autocompletion({ override: [complete], activateOnCompletion: option => !!option.continueCompletion }),
  keymap.of([
    { key: 'Mod-s', run: download },
    { key: 'Mod-o', run: openFile },
    { key: 'F2', run: startRename }
  ]),
  EditorView.updateListener.of(update => {
    if (update.docChanged) check(update.state)
    if (update.docChanged || update.selectionSet) updateCursor(update.state)
    if (update.docChanged || update.selectionSet ||
        update.startState.field(foldState) !== update.state.field(foldState)) save()
  })
]
const view = new EditorView({ parent: $('#editor') })

const tabs = new DocumentTabs(view, extensions)

function showName(tab) {
  tab.filename.querySelector('span').textContent = tab.name
  tab.filename.title = tab.name + (tab === tabs.active ? ' — Click or press F2 to rename' : '')
  tab.close.title = 'Close ' + tab.name
  tab.close.setAttribute('aria-label', tab.close.title)
  tab.filename.hidden = false
  tab.rename.hidden = true
  if (tab === tabs.active) document.title = tab.name + ' · AEON Studio'
}

function startRename() {
  const { rename, filename, name } = tabs.active
  rename.value = name
  filename.hidden = true
  rename.hidden = false
  rename.focus()
  rename.setSelectionRange(0, name.replace(/\.aeon$/i, '').length)
  return true
}

function finishRename(tab, cancel = false) {
  if (tab.rename.hidden) return
  if (!cancel) tab.name = renameFile(tab.rename.value, tab.name)
  showName(tab)
  save()
}

function mount(tab) {
  const element = $('#tab-template').content.firstElementChild.cloneNode(true)
  const filename = element.querySelector('.filename')
  const rename = element.querySelector('.rename')
  const close = element.querySelector('.close')
  Object.assign(tab, { element, filename, rename, close, dirty: element.querySelector('.dirty') })
  element.onclick = event => {
    if (close.contains(event.target) || event.target === rename) return
    if (tab === tabs.active) startRename()
    else activate(tab)
  }
  filename.onkeydown = event => {
    if (event.key === 'F2') {
      event.preventDefault()
      if (tab !== tabs.active) activate(tab)
      startRename()
    }
  }
  rename.onblur = () => finishRename(tab)
  rename.onkeydown = event => {
    if (event.isComposing) return
    const shortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's'
    if (!shortcut && event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    finishRename(tab, event.key === 'Escape')
    view.focus()
    if (shortcut) download()
  }
  close.onclick = () => {
    if (tabs.changed(tab) && !confirm('Close ' + tab.name + ' and discard its draft across tabs? Keep a downloaded copy first.')) return
    const next = tabs.close(tab)
    element.remove()
    if (next !== tabs.active) activate(next)
    else {
      view.focus()
      save()
    }
  }
  filename.setAttribute('aria-pressed', 'false')
  showName(tab)
  refreshIcons(element)
  $('#toolbar').append(element)
}

function activate(tab) {
  const previous = tabs.active
  if (previous) finishRename(previous)
  if (!tab.element) mount(tab)
  tabs.select(tab)
  if (previous) {
    previous.filename.setAttribute('aria-pressed', 'false')
    showName(previous)
  }
  tab.filename.setAttribute('aria-pressed', 'true')
  showName(tab)
  tab.element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  symbols = []
  $('#outline').replaceChildren()
  updateCursor(view.state)
  check(view.state)
  if (!restoring) view.focus()
  save()
}

function load(...args) {
  activate(tabs.add(...args))
}

function jump(from) {
  view.dispatch({ selection: { anchor: from }, scrollIntoView: true })
  if (matchMedia('(max-width: 800px)').matches) $('main').classList.remove('toggle')
  view.focus()
}

function row(from, text, detail) {
  const button = document.createElement('button')
  const label = document.createElement('span')
  const meta = document.createElement('small')
  label.textContent = text
  meta.textContent = detail
  button.append(label, meta)
  button.onclick = () => jump(from)
  return button
}

function render({ diagnostics, marks, folds = new Map(), pairs = new Map(), symbols: outline, references = [], ranges, assignmentSites, valueTypes, sansa, headers }) {
  view.dispatch({ effects: [
    ...setDiagnostics(view.state, diagnostics).effects, paint.of(marks), setFolds.of(folds), setPairs.of(pairs)
  ] })
  symbols = outline
  currentTypes = valueTypes
  pendingAnalysis.resolve({ references, ranges, assignmentSites, valueTypes, sansa, headers })
  $('#outline').inert = false
  const rows = document.createDocumentFragment()
  for (const s of symbols) {
    const button = row(s.from, s.name, s.type.replace('clonereference', 'reference'))
    button.style.paddingLeft = 20 + Math.min(6, s.depth) * 18 + 'px'
    button.title = s.path
    rows.append(button)
  }
  $('#outline').replaceChildren(rows)
  if (!symbols.length) $('#outline').textContent = 'No bindings yet'
  updateCursor(view.state)
  $('#count').textContent = diagnostics.length
  const results = $('#results')
  results.replaceChildren()
  for (const d of diagnostics) {
    const line = view.state.doc.lineAt(d.from)
    const button = row(d.from, d.message, 'Ln ' + line.number + ', Col ' + (d.from - line.from + 1))
    button.className = d.severity
    button.title = d.source
    const icon = document.createElement('i')
    icon.dataset.lucide = d.severity === 'error' ? 'circle-alert' : 'triangle-alert'
    button.prepend(icon)
    results.append(button)
  }
  if (!diagnostics.length) results.innerHTML = '<i data-lucide="circle-check"></i>No problems found'
  $('#status').textContent = diagnostics.length ? 'Check problems' : '✓  Checks passed'
  refreshIcons(results)
}

function failure(message) {
  render({ symbols: [], marks: [], diagnostics: [
    { from: 0, to: 0, severity: 'error', message: 'Analysis failed. ' + message, source: 'IDE' }
  ] })
}
worker.onerror = error => failure(error.message)
worker.onmessage = ({ data }) => {
  if (data.revision !== revision) return
  if (data.failure) failure(data.failure)
  else render(data)
}

function openFile() {
  $('#file').click()
  return true
}
$('#file').onchange = async event => {
  const files = Array.from(event.target.files)
  event.target.value = ''
  let last
  for (const file of files) {
    try {
      const tab = tabs.add(file.name, await file.text())
      mount(tab)
      save()
      last = tab
    } catch (error) {
      alert('Could not open ' + file.name + '. ' + error.message)
    }
  }
  if (last?.element.isConnected && last !== tabs.active) activate(last)
}
function download() {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([view.state.doc.toString()], { type: 'text/plain;charset=utf-8' }))
  finishRename(tabs.active)
  link.download = downloadName(tabs.active.name)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  // A Blob link cannot report cancellation or successful persistence.
  // Keep the loaded baseline for tab close and beforeunload protection.
  return true
}
window.addEventListener('beforeunload', event => {
  storage?.flush()
  const dirty = tabs.items.some(tab => tabs.changed(tab))
  if (storage ? storage.unsafe(dirty) : dirty) {
    event.preventDefault()
    event.returnValue = true
  }
})
$('#new').onclick = () => load()
$('#open').onclick = openFile
$('#download').onclick = download
$('#suggest').onclick = () => { view.focus(); startCompletion(view) }
$('#toggle').onclick = () => $('main').classList.toggle('toggle')
$('#collapse').onclick = () => {
  $('#results').hidden = !$('#results').hidden
  $('#collapse').setAttribute('aria-expanded', String(!$('#results').hidden))
}

function restore(workspace) {
  restoring = true
  try {
    const target = tabs.restore(workspace)
    const toolbar = $('#toolbar')
    toolbar.replaceChildren()
    for (const tab of tabs.items) {
      if (!tab.element) mount(tab)
      else toolbar.append(tab.element)
      showName(tab)
      tab.dirty.hidden = !tabs.changed(tab)
    }
    if (target !== tabs.active) activate(target)
    else target.element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  } finally {
    restoring = false
  }
}

function storageStatus(label, details) {
  const indicator = $('#storage')
  if (indicator.textContent !== label) indicator.textContent = label
  indicator.title = details
  indicator.classList.toggle('warning', label === 'Session only' || label === 'Conflict preserved')
}

async function startStorage() {
  document.body.inert = true
  try {
    storage = persist({
      capture: () => tabs.capture(), restore, status: storageStatus,
      editingName: () => !tabs.active.rename.hidden,
      createBlank: () => tabs.blankRecord(),
      worker: new Worker(new URL('./persistence.worker.js', import.meta.url), { type: 'module' }),
      channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel('aeon-studio-workspace') : null
    })
    await storage.ready
    window.addEventListener('focus', storage.sync)
    view.scrollDOM.addEventListener('scrollend', () => {
      if (view.hasFocus && !document.hidden) save()
    })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) storage.flush()
      else storage.sync()
    })
  } catch (error) {
    storageStatus('Session only', error.message)
  } finally {
    document.body.inert = false
    view.focus()
  }
}

refreshIcons()
if (local) {
  $('#grammar').textContent = 'Local · header-prose'
  load('mission.aeon', documentExample, documentExample.indexOf('brief'))
} else load('mission.aeon', example, example.indexOf('name'))
startStorage()
