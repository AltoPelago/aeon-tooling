import { downloadName, renameFile } from './filename.js'
import { editorSetup, setFolds } from './editor-setup.js'
import { EditorView, Decoration, keymap } from '@codemirror/view'
import { EditorState, StateField, StateEffect } from '@codemirror/state'
import { autocompletion, startCompletion } from '@codemirror/autocomplete'
import { aeonPairs, attributes, indentation } from './indentation.js'
import { setDiagnostics, lintGutter } from '@codemirror/lint'
import { createIcons, Plus, FolderOpen, Download, FileCode2, Sparkles, PanelRight,
  ChevronDown, ListTree, Lightbulb, CircleCheck, CircleAlert, TriangleAlert, Pencil } from 'lucide'
import { local } from './grammar.js'
import { example, documentExample } from './example.js'
import { hint, suggestions } from './hints.js'

const $ = selector => document.querySelector(selector)
const icons = { Plus, FolderOpen, Download, FileCode2, Sparkles, PanelRight,
  ChevronDown, ListTree, Lightbulb, CircleCheck, CircleAlert, TriangleAlert, Pencil }
const refreshIcons = () => createIcons({ icons, attrs: { width: 17, height: 17 } })
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
let revision = 0, timer, symbols = [], original, pendingReferences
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
  // Local prose spans and reference paths must both match the current edit.
  let references = []
  if (local || /~>?[\w.-]*$/.test(before)) {
    context.addEventListener('abort', () => {}, { onDocChange: true })
    references = await pendingReferences.promise
    if (context.aborted || view.state.doc !== context.state.doc) return null
  }
  if (local && symbols.some(s => s.type === 'prose' && s.from < line.from && context.pos < s.to)) return null
  // A manual request on an existing key edits its type without replacing the value.
  const binding = line.text.match(/^(\s*[\w-]+)(:[\w<>]+)?\s*=/)
  if (context.explicit && binding && before.length <= binding[1].length) {
    const from = line.from + binding[1].length
    return {
      from: context.pos,
      options: suggestions('key:', []).options.map(option => ({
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
  const result = suggestions(before, references, context.explicit)
  return result ? { from: context.pos - result.prefix.length, options: result.options } : null
}

function updateCursor(state) {
  const pos = state.selection.main.head
  const line = state.doc.lineAt(pos)
  $('#position').textContent = 'Ln ' + line.number + ', Col ' + (pos - line.from + 1)
  const active = symbols.findLastIndex(s => s.from <= pos && pos <= s.to)
  const [title, text, example] = hint(line.text, symbols[active])
  $('#hint h3').textContent = title
  $('#hint p').textContent = text
  $('#hint pre').textContent = example
  const outline = $('#outline')
  outline.querySelector('.active')?.classList.remove('active')
  outline.children[active]?.classList.add('active')
}

function check(state) {
  clearTimeout(timer)
  pendingReferences?.resolve([])
  pendingReferences = Promise.withResolvers()
  revision++
  $('#dirty').hidden = state.doc.eq(original)
  $('#status').textContent = 'Checking…'
  $('#results').textContent = 'Checking document…'
  $('#count').textContent = '…'
  $('#outline').inert = true
  timer = setTimeout(() => worker.postMessage({ revision, source: state.doc.toString() }), 140)
}

const extensions = [
  editorSetup, colors, lintGutter(), aeonPairs, attributes, indentation,
  EditorView.contentAttributes.of({ 'aria-label': 'AEON source', spellcheck: 'false' }),
  autocompletion({ override: [complete] }),
  keymap.of([
    { key: 'Mod-s', run: download },
    { key: 'Mod-o', run: openFile },
    { key: 'F2', run: startRename }
  ]),
  EditorView.updateListener.of(update => {
    if (update.docChanged) check(update.state)
    if (update.docChanged || update.selectionSet) updateCursor(update.state)
  })
]
const view = new EditorView({ parent: $('#editor') })

const filename = $('#filename')
const filenameLabel = $('#filename span')
const rename = $('#rename')

function showName(name) {
  filenameLabel.textContent = name
  filename.title = name + ' — Click or press F2 to rename'
  document.title = name + ' · AEON Studio'
  filename.hidden = false
  rename.hidden = true
}

function startRename() {
  rename.value = filenameLabel.textContent
  filename.hidden = true
  rename.hidden = false
  rename.focus()
  rename.setSelectionRange(0, rename.value.replace(/\.aeon$/i, '').length)
  return true
}

function finishRename(cancel = false) {
  if (rename.hidden) return
  const previous = filenameLabel.textContent
  showName(cancel ? previous : renameFile(rename.value, previous))
}

filename.onclick = startRename
filename.onkeydown = event => {
  if (event.key === 'F2') startRename()
}
rename.onblur = () => finishRename()
rename.onkeydown = event => {
  if (event.isComposing) return
  const save = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's'
  if (!save && event.key !== 'Enter' && event.key !== 'Escape') return
  event.preventDefault()
  finishRename(event.key === 'Escape')
  view.focus()
  if (save) download()
}

function load(name, doc, anchor = 0) {
  const state = EditorState.create({ doc, extensions, selection: { anchor } })
  original = state.doc
  symbols = []
  showName(name)
  $('#outline').replaceChildren()
  view.setState(state)
  updateCursor(state)
  check(state)
  view.focus()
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

function render({ diagnostics, marks, folds = new Map(), symbols: outline, references: paths = [] }) {
  view.dispatch({ effects: [
    ...setDiagnostics(view.state, diagnostics).effects, paint.of(marks), setFolds.of(folds)
  ] })
  symbols = outline
  pendingReferences.resolve(paths)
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
  refreshIcons()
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

function canReplace() {
  return view.state.doc.eq(original) || confirm('Discard changes to this document? Make sure you have kept a downloaded copy.')
}
function openFile() {
  $('#file').click()
  return true
}
$('#file').onchange = async event => {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file) return
  try {
    const text = await file.text()
    if (canReplace()) load(file.name, text)
  } catch (error) {
    alert('Could not open file. ' + error.message)
  }
}
function download() {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([view.state.doc.toString()], { type: 'text/plain;charset=utf-8' }))
  finishRename()
  link.download = downloadName(filenameLabel.textContent)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  // A Blob link cannot report cancellation or successful persistence.
  // Keep the loaded baseline for New, Open and beforeunload protection.
  return true
}
window.addEventListener('beforeunload', event => {
  if (!view.state.doc.eq(original)) {
    event.preventDefault()
    event.returnValue = true
  }
})
$('#new').onclick = () => { if (canReplace()) load('untitled.aeon', '') }
$('#open').onclick = openFile
$('#download').onclick = download
$('#suggest').onclick = () => { view.focus(); startCompletion(view) }
$('#toggle').onclick = () => $('main').classList.toggle('toggle')
$('#collapse').onclick = () => {
  $('#results').hidden = !$('#results').hidden
  $('#collapse').setAttribute('aria-expanded', String(!$('#results').hidden))
}
refreshIcons()
if (local) {
  $('#grammar').textContent = 'Local · header-prose'
  load('mission.aeon', documentExample, documentExample.indexOf('brief'))
} else load('mission.aeon', example, example.indexOf('name'))
