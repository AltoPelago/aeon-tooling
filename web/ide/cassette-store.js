import { validateWorkspace } from './workspace.js'

// Cassette's UTF-8 codec consumes a leading BOM and replaces lone surrogates.
// Keep ordinary text directly readable and escape only exceptional fields.
function encode(record) {
  const escaped = []
  for (const key of ['name', 'source', 'original']) {
    if (/^\uFEFF|[\uD800-\uDFFF]/u.test(record[key])) {
      record[key] = JSON.stringify(record[key])
      escaped.push(key)
    }
  }
  if (escaped.length) record.escaped = JSON.stringify(escaped)
  return record
}

function decode(record) {
  const fields = Object.fromEntries(record.entries.map(({ key, value }) => [key, value.value]))
  if (fields.escaped) {
    for (const key of JSON.parse(fields.escaped)) {
      if (!['name', 'source', 'original'].includes(key)) throw Error('Invalid escaped field')
      fields[key] = JSON.parse(fields[key])
    }
    delete fields.escaped
  }
  return fields
}

// The manifest and individual document records commit in the same transaction.
// Source and baseline remain ordinary Cassette strings, never parsed AEON.
export function exchange(db, { revision, patch, seed }) {
  const token = () => db.databaseIdHex + '/' + db.revision
  if (revision !== token()) {
    const manifest = db.read('$.workspace')
    if (!manifest) {
      if (!seed || db.revision !== 0n) throw Error('Missing workspace')
      validateWorkspace(seed)
      patch = { active: seed.active, ids: seed.documents.map(d => d.id), writes: seed.documents, removed: [] }
    } else {
      const { version, active, ids } = JSON.parse(manifest.value)
      if (version !== 1 || !Array.isArray(ids) || new Set(ids).size !== ids.length || !ids.includes(active)) {
        throw Error('Invalid workspace manifest')
      }
      const documents = ids.map(id => {
        if (typeof id !== 'string' || !/^d[a-f0-9]{32}$/.test(id)) throw Error('Invalid document ID')
        const record = db.read('$.' + id)
        return { ...decode(record), id }
      })
      return { revision: token(), workspace: validateWorkspace({ version, active, documents }) }
    }
  }
  if (patch) {
    // The worker holds the workspace lock. Resolve partial renames against
    // the durable record to preserve peer cursors and escaped filenames.
    const writes = patch.writes.map(write => write.name && !write.type
      ? { ...decode(db.read('$.' + write.id)), ...write } : write)
    db.transaction(tx => {
      for (const id of patch.removed) tx.delete('$.' + id)
      for (const { id, ...record } of writes) {
        if (record.type) tx.set('$.' + id, encode(record))
        else tx.set('$.' + id + '.editor', record.editor)
      }
      tx.set('$.workspace', JSON.stringify({ version: 1, active: patch.active, ids: patch.ids }))
    })
  }
  return { revision: token(), committed: !!patch }
}
