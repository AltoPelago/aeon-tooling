// The storage format deliberately knows nothing about AEON or CodeMirror.
// Each editor owns its opaque editor string. Source may be incomplete or invalid.
export function documentId() {
  return 'd' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export function validateWorkspace(workspace) {
  const ids = new Set()
  if (workspace?.version !== 1 || !Array.isArray(workspace.documents)) throw Error('Unknown workspace format')
  for (const doc of workspace.documents) {
    if (!doc || typeof doc.id !== 'string' || !/^d[a-f0-9]{32}$/.test(doc.id) || ids.has(doc.id) ||
        !doc.name || !doc.type || ['name', 'type', 'source', 'original', 'editor'].some(key => typeof doc[key] !== 'string')) {
      throw Error('Invalid workspace document')
    }
    ids.add(doc.id)
  }
  if (!ids.has(workspace.active)) throw Error('Missing active document')
  return workspace
}

function index(workspace) {
  return new Map(workspace.documents.map(doc => [doc.id, doc]))
}

function sameBuffer(a, b) {
  return a === b || !!(a && b && a.type === b.type &&
    a.source === b.source && a.original === b.original)
}

function sameContent(a, b) {
  return sameBuffer(a, b) && a?.name === b?.name
}

export function changes(base, next) {
  const before = index(base)
  const writes = []
  for (const doc of next.documents) {
    const old = before.get(doc.id)
    before.delete(doc.id)
    if (!sameBuffer(old, doc)) writes.push(doc)
    else if (old.name !== doc.name) {
      const rename = { id: doc.id, name: doc.name }
      if (old.editor !== doc.editor) rename.editor = doc.editor
      writes.push(rename)
    } else if (old.editor !== doc.editor) writes.push({ id: doc.id, editor: doc.editor })
  }
  if (!writes.length && !before.size && base.active === next.active) return null
  return { writes, removed: [...before.keys()], active: next.active, ids: next.documents.map(doc => doc.id) }
}

// Three-way merge on a stale revision. A close wins over a cursor move,
// but cannot discard a concurrent edit. Divergent edits become separate drafts.
export function mergeWorkspace(base, local, remote, createBlank) {
  const before = index(base)
  const here = index(local)
  const documents = []
  const baseline = []
  let active = local.active
  let recovered = false
  for (const theirs of remote.documents) {
    const ours = here.get(theirs.id)
    const old = before.get(theirs.id)
    here.delete(theirs.id)
    // An unchanged editor in this window is not a write to the peer's cursor.
    // Diff later moves against the local position, even after a peer refresh.
    baseline.push(old && ours && ours.editor === old.editor && sameBuffer(old, theirs)
      ? { ...theirs, editor: old.editor } : theirs)
    if (sameContent(ours, old)) {
      documents.push(sameBuffer(ours, theirs) ? { ...theirs, editor: ours.editor } : theirs)
    } else if (sameContent(theirs, old) || sameContent(ours, theirs)) {
      if (ours) documents.push(ours)
    } else {
      documents.push(theirs)
      recovered = true
      if (ours) {
        const copy = { ...ours, id: documentId(), name: 'Recovered - ' + ours.name }
        if (active === ours.id) active = copy.id
        documents.push(copy)
      }
    }
  }
  for (const doc of here.values()) {
    const old = before.get(doc.id)
    if (!sameContent(doc, old)) {
      documents.push(doc)
      if (old) recovered = true
    }
  }
  // Two windows may each close the other's last remaining tab.
  if (!documents.length) documents.push(createBlank())
  if (!documents.some(doc => doc.id === active)) active = documents[0].id
  return { workspace: { version: 1, active, documents }, baseline: { ...remote, documents: baseline }, recovered }
}
