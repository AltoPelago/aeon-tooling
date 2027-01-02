import { Compartment } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { validateTheme } from './settings.js'

const themes = {}
for (const name of ['light', 'dark']) {
  themes[name] = [
    EditorView.theme({}, { dark: name === 'dark' }),
    EditorView.editorAttributes.of({ 'data-aeon-theme': name })
  ]
}

export function editorTheme(parent, initial, onThemeChange) {
  const compartment = new Compartment()
  const media = parent.ownerDocument.defaultView.matchMedia('(prefers-color-scheme: dark)')
  let preference = validateTheme(initial), view
  const resolved = () => preference === 'system' ? (media.matches ? 'dark' : 'light') : preference
  function effect(state) {
    const next = themes[resolved()]
    return compartment.get(state) === next ? [] : [compartment.reconfigure(next)]
  }
  function update() {
    if (!view) return
    const effects = effect(view.state)
    if (effects.length) view.dispatch({ effects })
    onThemeChange?.(resolved(), preference)
  }
  function systemChanged() {
    if (preference === 'system') update()
  }
  return {
    extension: compartment.of(themes[resolved()]), effect,
    get: () => preference, resolved,
    set(name) { preference = validateTheme(name); update() },
    mount(editor) {
      view = editor
      media.addEventListener('change', systemChanged)
      update()
    },
    destroy() {
      media.removeEventListener('change', systemChanged)
      view = undefined
    }
  }
}
