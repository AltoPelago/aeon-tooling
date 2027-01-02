// Options describe the individual editor instance. The host owns persistence.
export const capabilityDefaults = Object.freeze({
  editable: true,
  lineNumbers: true,
  activeLine: true,
  autoPairs: true,
  completions: true,
  hover: true,
  inlineDiagnostics: true,
  quickFixes: true,
  navigation: true,
  referenceHighlighting: true,
  breadcrumbs: true,
  rename: true,
  formatting: true,
  structuralSelection: true,
  moveStructures: true,
  docCommentEditing: true,
  docCommentPreview: true
})

export function capabilitiesWith(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch))
    throw new TypeError('Expected an object with AEON capability settings.')
  const next = { ...base }
  for (const [name, value] of Object.entries(patch)) {
    if (!Object.hasOwn(capabilityDefaults, name) || typeof value !== 'boolean')
      throw new TypeError('Expected a known boolean AEON capability: ' + name)
    next[name] = value
  }
  return Object.freeze(next)
}

export function validateTheme(theme) {
  if (!['light', 'dark', 'system'].includes(theme))
    throw new RangeError('Expected light, dark or system theme.')
  return theme
}
