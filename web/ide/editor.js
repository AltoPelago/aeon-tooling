import { capabilityDefaults, capabilitiesWith } from './settings.js'
import { editorTheme } from './theme.js'
import { moveController } from './move.js'
import { breadcrumbsAt } from './breadcrumbs.js'
import { structuralSelection } from './structural-selection.js'
import { formatController } from './formatting.js'
import { quickFixController, withoutQuickFixes } from './quick-fixes.js'
import './editor.css'
import { renameController, withoutRename } from './rename.js'
import { getHover, hoverExtensions, setHovers } from './hover.js'
import { navigation, setNavigation } from './navigation.js'
import { undo, redo } from '@codemirror/commands'
import { previews, setPreviews } from './preview-state.js'
import { parseAnd } from 'and-core'
import { andSuggestions, andShortcuts } from './and-comments.js'
import { coreSetup, activeLineExtensions, lineNumberExtensions, pairExtensions, tabNavigation, setFolds, setPairs } from './editor-setup.js'
import { EditorView, Decoration } from '@codemirror/view'
import { Compartment, EditorState, StateField, StateEffect } from '@codemirror/state'
import { autocompletion, startCompletion } from '@codemirror/autocomplete'
import { aeonPairs, attributes, indentation } from './indentation.js'
import { setDiagnostics, lintGutter } from '@codemirror/lint'
import { tokenize } from '@altopelago/aeon-lexer'
import { grammar, local, docCommentRange, groupDocComments } from './grammar.js'
import { hint, insertSpacedBinding, suggestions, typeOptions } from './hints.js'

export { capabilityDefaults }
export { createDiagnosticMarker } from './host-diagnostic.js'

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

// A host owns its layout, document storage and application shortcuts.
// Each instance owns its analysis, completions and CodeMirror view.
export function createEditor({
  parent, value = '', label = 'AEON source', extensions: extra = [], hover = true,
  capabilities = {}, theme = 'light', onThemeChange, lineWrapping = false,
  onChange, onCursor, onChecking, onAnalysis, onReferences, onQuickFixes, onBreadcrumbs, onMoveError
}) {
  let options = capabilitiesWith({ ...capabilityDefaults, hover }, capabilities)
  const appearance = editorTheme(parent, theme, onThemeChange)
  const features = new Compartment()
  const enabled = name => options.editable && options[name]
  const disabled = () => Promise.resolve({ ok: false, message: 'This command is disabled.' })
  let latest
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  const moving = moveController(worker, onMoveError)
  const selecting = structuralSelection(worker)
  const formatting = formatController(worker)
  const renaming = renameController(worker)
  let revision = 0, timer, pendingAnalysis, destroyed = false
  let crumbs = [], lastCrumb
  let currentDocs, currentTypes, symbols = [], diagnostics = []
  const fixes = quickFixController(worker, async () => {
    const analysis = await pendingAnalysis.promise
    if (!destroyed) return analysis.diagnostics
  }, onQuickFixes)

  async function complete(context) {
    const line = context.state.doc.lineAt(context.pos)
    const before = line.text.slice(0, context.pos - line.from)
    // A multiline doc comment can start far above the current line. Resolve
    // its lexer span before treating any punctuation as AEON syntax.
    context.addEventListener('abort', () => {}, { onDocChange: true })
    const analysis = await pendingAnalysis.promise
    if (destroyed || context.aborted || view.state.doc !== context.state.doc) return null
    const doc = analysis.docComments?.find(s => s.from <= context.pos && context.pos <= s.to)
    if (doc) return options.docCommentEditing && parseAnd ? andSuggestions(context, doc, parseAnd) : null
    if (/^\s*\/\/[^#]/.test(before)) return null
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
    return { from: context.pos - result.prefix.length, options: result.options, filter: result.filter }
  }

  function updateCursor(state) {
    if (onBreadcrumbs) {
      const trail = options.breadcrumbs ? breadcrumbsAt(state, crumbs) : []
      const key = trail.at(-1)?.from ?? -1
      if (lastCrumb !== key) {
        lastCrumb = key
        onBreadcrumbs(trail)
      }
    }
    if (!onCursor) return
    const pos = state.selection.main.head
    const line = state.doc.lineAt(pos)
    const active = symbols.findLastIndex(s => s.from <= pos && pos <= s.to)
    const [title, text, example] = hint(line.text, symbols[active], currentTypes, line.from)
    onCursor({ line: line.number, column: pos - line.from + 1, active, hint: { title, text, example } })
  }

  function check(state) {
    moving.cancel()
    selecting.reset()
    formatting.cancel()
    renaming.cancel()
    fixes.reset()
    clearTimeout(timer)
    pendingAnalysis?.resolve({ references: [] })
    latest = undefined
    crumbs = []
    currentDocs = undefined
    currentTypes = undefined
    pendingAnalysis = Promise.withResolvers()
    const request = ++revision
    timer = setTimeout(() => worker.postMessage({ revision: request, source: state.doc.toString() }), 140)
    onChecking?.()
  }

  // Use the worker spans when available. Immediately after an edit, check
  // the lexer synchronously so ordinary bracket pairing never has to wait.
  function findDocComment(state, from, to) {
    const contains = site => site && site.from <= from && to <= site.to
    if (currentDocs) return currentDocs.find(contains)
    const source = state.sliceDoc()
    const { tokens } = tokenize(source, { ...grammar, includeComments: true })
    return groupDocComments(source, tokens.map(docCommentRange).filter(Boolean)).find(contains)
  }

  const nav = navigation(onReferences, run => {
    const request = revision
    pendingAnalysis.promise.then(() => {
      if (!destroyed && options.navigation && revision === request) run()
    })
  })
  const completion = autocompletion({ override: [complete], activateOnCompletion: option => !!option.continueCompletion })
  const spacedBinding = EditorView.inputHandler.of((view, from, to, text) =>
    insertSpacedBinding(view, from, to, text, latest?.bindingHeads))
  const comments = andShortcuts(findDocComment, parseAnd)
  const gutter = lintGutter()
  function configured() {
    return [
      options.editable ? [] : [EditorState.readOnly.of(true), EditorView.editable.of(false)],
      options.lineNumbers ? lineNumberExtensions : [],
      options.activeLine ? activeLineExtensions : [],
      enabled('moveStructures') ? moving.extensions : [],
      options.structuralSelection ? selecting.extensions : [],
      enabled('formatting') ? formatting.extensions : [],
      enabled('quickFixes') ? fixes.extensions : [],
      enabled('rename') ? renaming.extensions : [],
      hoverExtensions(options.hover),
      options.navigation ? nav.controls : [],
      options.referenceHighlighting ? nav.highlights : [],
      enabled('docCommentEditing') ? comments : [],
      colors, options.docCommentPreview ? previews : [],
      options.inlineDiagnostics ? gutter : [],
      enabled('autoPairs') ? [pairExtensions, aeonPairs, spacedBinding, attributes] : [],
      enabled('completions') ? completion : [],
      EditorView.contentAttributes.of({
        'aria-label': label, spellcheck: 'false',
        ...(options.editable ? { 'aria-description': 'Tab indents. Press Escape then Tab or Shift+Tab to leave the editor.' }
          : { 'aria-readonly': 'true', tabindex: '0' })
      })
    ]
  }
  let activeFeatures = configured()
  const extensions = [
    appearance.extension, features.of(activeFeatures), nav.index,
    coreSetup, tabNavigation(), indentation, lineWrapping ? EditorView.lineWrapping : [],
    EditorView.editorAttributes.of({ class: 'aeon-editor' }),
    EditorView.updateListener.of(update => {
      if (update.docChanged) {
        check(update.state)
        onChange?.(update.state.sliceDoc())
      }
      if (update.docChanged || update.selectionSet) updateCursor(update.state)
    }),
    extra
  ]
  const view = new EditorView({ parent, doc: value, extensions })

  function diagnosticEffects(analysis) {
    diagnostics = enabled('quickFixes') ? analysis.diagnostics :
      analysis.diagnostics.map(d => d.hasQuickFix ? { ...d, hasQuickFix: false } : d)
    return setDiagnostics(view.state, options.inlineDiagnostics ? fixes.lint(diagnostics) : []).effects
  }

  function render(analysis) {
    const { marks, folds = new Map(), pairs = new Map(), previewSites = [] } = analysis
    latest = analysis
    crumbs = analysis.breadcrumbs ?? []
    symbols = analysis.symbols
    currentDocs = analysis.docComments ?? []
    currentTypes = analysis.valueTypes
    view.dispatch({ effects: [
      ...diagnosticEffects(analysis), paint.of(marks),
      setNavigation.of(analysis.navigation ?? []), setHovers.of(analysis.hovers ?? []),
      setPreviews.of(previewSites), setFolds.of(folds), setPairs.of(pairs)
    ] })
    pendingAnalysis.resolve(analysis)
    onAnalysis?.({ diagnostics, symbols })
    updateCursor(view.state)
  }

  function failure(message) {
    moving.cancel()
    selecting.reset()
    formatting.cancel()
    renaming.cancel()
    fixes.reset()
    render({ symbols: [], references: [], marks: [], diagnostics: [
      { from: 0, to: 0, severity: 'error', message: 'Analysis failed. ' + message, source: 'IDE' }
    ] })
  }
  worker.onerror = error => failure(error.message)
  worker.onmessage = ({ data }) => {
    if (data.moveId !== undefined) return moving.receive(data)
    if (data.selectionId !== undefined) return selecting.receive(data)
    if (data.formatId !== undefined) return formatting.receive(data)
    if (data.fixId !== undefined) return fixes.receive(data)
    if (data.renameId !== undefined) return renaming.receive(data)
    if (data.revision !== revision) return
    if (data.failure) failure(data.failure)
    else render(data)
  }

  function refresh() {
    symbols = []
    diagnostics = []
    check(view.state)
    updateCursor(view.state)
  }

  function setCapabilities(patch) {
    if (destroyed) return
    const next = capabilitiesWith(options, patch)
    if (Object.keys(next).every(name => options[name] === next[name])) return
    const previous = options
    options = next
    if (!enabled('moveStructures')) moving.cancel()
    if (!enabled('rename')) renaming.cancel()
    if (!enabled('formatting')) formatting.cancel()
    if (!enabled('quickFixes')) fixes.reset()
    if (!options.structuralSelection) selecting.reset()
    activeFeatures = configured()
    const effects = [features.reconfigure(activeFeatures)]
    const fixesChanged = enabled('quickFixes') !== (previous.editable && previous.quickFixes)
    if (latest && (fixesChanged || previous.inlineDiagnostics !== options.inlineDiagnostics))
      effects.push(...diagnosticEffects(latest))
    if (latest && !previous.docCommentPreview && options.docCommentPreview)
      effects.push(setPreviews.of(latest.previewSites ?? []))
    view.dispatch({ effects })
    if (latest && fixesChanged) onAnalysis?.({ diagnostics, symbols })
    if (previous.breadcrumbs !== options.breadcrumbs) updateCursor(view.state)
  }

  function setState(state) {
    state = withoutQuickFixes(withoutRename(state))
    const effects = appearance.effect(state)
    if (features.get(state) !== activeFeatures) effects.push(features.reconfigure(activeFeatures))
    view.setState(effects.length ? state.update({ effects }).state : state)
    refresh()
  }

  appearance.mount(view)
  refresh()
  return {
    // Advanced hosts can keep a complete CodeMirror state per document.
    view, extensions, setState,
    getCapabilities: () => options, setCapabilities,
    getTheme: appearance.get, getResolvedTheme: appearance.resolved, setTheme: appearance.set,
    getValue: () => view.state.sliceDoc(),
    setValue: doc => setState(EditorState.create({ doc, extensions })),
    getSelection: () => view.state.selection,
    moveStructureUp: () => enabled('moveStructures') ? moving.move(view, -1) : disabled(),
    moveStructureDown: () => enabled('moveStructures') ? moving.move(view, 1) : disabled(),
    expandSelection: () => options.structuralSelection ? selecting.run(view, true) : Promise.resolve(false),
    shrinkSelection: () => options.structuralSelection ? selecting.run(view, false) : Promise.resolve(false),
    formatDocument: () => enabled('formatting') ? formatting.format(view, false) : disabled(),
    formatSelection: () => enabled('formatting') ? formatting.format(view, true) : disabled(),
    getDiagnostics: () => diagnostics,
    getQuickFixes: pos => enabled('quickFixes') ? fixes.get(view, pos) : Promise.resolve([]),
    showQuickFixes: pos => enabled('quickFixes') ? fixes.show(view, pos) : Promise.resolve(false),
    applyQuickFix: fix => enabled('quickFixes') ? fixes.apply(view, fix) : false,
    getOutline: () => symbols,
    getBreadcrumbs: pos => options.breadcrumbs ? breadcrumbsAt(view.state, crumbs, pos) : [],
    getHover: pos => getHover(view.state, pos),
    prepareRename: pos => enabled('rename') ? renaming.prepare(view, pos) : disabled(),
    startRename: pos => enabled('rename') ? renaming.start(view, pos) : Promise.resolve(false),
    rename: (newName, pos) => enabled('rename') ? renaming.rename(view, newName, pos) : disabled(),
    getDefinition: pos => nav.getDefinition(view, pos),
    findReferences: pos => nav.findReferences(view, pos),
    goToDefinition: pos => options.navigation ? nav.goToDefinition(view, pos) : false,
    showReferences: pos => options.navigation ? nav.showReferences(view, pos) : false,
    focus: () => view.focus(),
    suggest: () => enabled('completions') ? startCompletion(view) : false,
    undo: () => undo(view),
    redo: () => redo(view),
    destroy() {
      if (destroyed) return
      destroyed = true
      appearance.destroy()
      moving.destroy()
      selecting.destroy()
      formatting.destroy()
      renaming.cancel()
      fixes.reset()
      clearTimeout(timer)
      pendingAnalysis.resolve({ references: [] })
      worker.onmessage = worker.onerror = null
      worker.terminate()
      view.destroy()
    }
  }
}
