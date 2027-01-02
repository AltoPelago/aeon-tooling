import { planMove } from './move-plan.js'
import { selectionIndex } from './selection-index.js'
import { planFormat } from './format-plan.js'
import { verifiedFixes } from './quick-fix-plan.js'
import { planRename } from './rename-plan.js'
import { parseAnd } from 'and-core'
import { previewSites } from './and-preview.js'
import { analyze } from './analysis.js'

// Core 0.21 uses Buffer.byteLength for its UTF-8 input limit.
globalThis.Buffer ??= { byteLength: text => new TextEncoder().encode(text).length }

let latest
self.onmessage = ({ data: { revision, source, renameId, pos, newName, fixId, index, formatId, ranges, selectionId,
  moveId, anchor, head, direction } }) => {
  if (moveId !== undefined) {
    try {
      self.postMessage({ moveId, result: planMove(source, anchor, head, direction) })
    } catch (error) {
      self.postMessage({ moveId, result: { ok: false, message: error.message } })
    }
    return
  }
  if (selectionId !== undefined) {
    try {
      const offsets = selectionIndex(source)
      self.postMessage({ selectionId, offsets }, [offsets.buffer])
    } catch {
      self.postMessage({ selectionId })
    }
    return
  }
  if (formatId !== undefined) {
    try {
      self.postMessage({ formatId, result: planFormat(source, ranges) })
    } catch (error) {
      self.postMessage({ formatId, result: { ok: false, message: error.message } })
    }
    return
  }
  if (fixId !== undefined) {
    try {
      self.postMessage({ fixId, fixes: latest ? verifiedFixes(latest.source, latest, index) : [] })
    } catch {
      self.postMessage({ fixId, fixes: [] })
    }
    return
  }
  if (renameId !== undefined) {
    try {
      self.postMessage({ renameId, result: planRename(source, pos, newName) })
    } catch (error) {
      self.postMessage({ renameId, result: { ok: false, message: error.message } })
    }
    return
  }
  latest = undefined
  try {
    const { fixCandidates, ...analysis } = analyze(source)
    const { diagnostics, references } = analysis
    diagnostics.forEach((d, i) => {
      const edit = fixCandidates[i]?.[0]
      if (!edit) return
      d.hasQuickFix = true
      // A missing closer can be reported at its opening token several
      // lines above the actual insertion site.
      d.quickFixFrom = edit.from
    })
    if (diagnostics.length) latest = { source, diagnostics, references, fixCandidates }
    analysis.previewSites = previewSites(source, analysis.docComments, parseAnd)
    self.postMessage({ revision, ...analysis })
  } catch (error) {
    self.postMessage({ revision, failure: error.message })
  }
}
