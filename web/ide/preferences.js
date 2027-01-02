import { capabilityDefaults, validateTheme } from './settings.js'

const key = 'aeon-studio.preferences.v1'
const groups = {
  Display: {
    lineNumbers: 'Line numbers', activeLine: 'Highlight current line',
    breadcrumbs: 'Breadcrumbs', referenceHighlighting: 'Highlight references',
    inlineDiagnostics: 'Inline diagnostics', docCommentPreview: '&ND previews'
  },
  Editing: {
    autoPairs: 'Auto-close pairs', completions: 'Suggestions',
    formatting: 'Formatting', docCommentEditing: '&ND editing',
    quickFixes: 'Quick fixes', rename: 'Semantic rename'
  },
  Navigation: {
    hover: 'Hover information', navigation: 'Definitions and references',
    structuralSelection: 'Expand and shrink selection', moveStructures: 'Move structures'
  }
}

export function preferences() {
  const capabilities = {}
  let theme = 'system'
  try {
    const stored = JSON.parse(localStorage.getItem(key))
    if (stored) {
      theme = validateTheme(stored.theme)
      for (const group of Object.values(groups)) {
        for (const name of Object.keys(group)) {
          const value = stored.capabilities?.[name]
          if (typeof value === 'boolean') capabilities[name] = value
        }
      }
    }
  } catch { /* Storage may be unavailable or contain an older schema. */ }
  return { theme, capabilities, onThemeChange: name => { document.documentElement.dataset.theme = name } }
}

export function settingsDialog(editor) {
  const $ = selector => document.querySelector(selector)
  const dialog = $('#preferences')
  const inputs = new Map()
  function sync() {
    const options = editor.getCapabilities()
    $('#theme').value = editor.getTheme()
    for (const [name, input] of inputs) input.checked = options[name]
    $('#suggest').hidden = !options.completions
    $('#format').hidden = !options.formatting
    $('#breadcrumbs').hidden = !options.breadcrumbs
    $('#structure-bar').hidden = !options.breadcrumbs && !options.moveStructures
    $('#move-up').hidden = $('#move-down').hidden = !options.moveStructures
  }
  function save() {
    sync()
    try {
      localStorage.setItem(key, JSON.stringify({ theme: editor.getTheme(), capabilities: editor.getCapabilities() }))
    } catch { $('#status').textContent = 'Settings apply for this session only' }
  }
  for (const [name, options] of Object.entries(groups)) {
    const section = document.createElement('fieldset')
    const title = document.createElement('legend')
    title.textContent = name
    const grid = document.createElement('div')
    for (const [option, text] of Object.entries(options)) {
      const label = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.name = option
      input.onchange = () => {
        editor.setCapabilities({ [option]: input.checked })
        save()
      }
      inputs.set(option, input)
      label.append(input, text)
      grid.append(label)
    }
    section.append(title, grid)
    $('#capabilities').append(section)
  }
  $('#settings').onclick = () => dialog.showModal()
  $('#theme').onchange = event => {
    editor.setTheme(event.target.value)
    save()
  }
  $('#defaults').onclick = () => {
    editor.setTheme('system')
    editor.setCapabilities(capabilityDefaults)
    save()
  }
  sync()
}
