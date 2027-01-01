import { validateWorkspace } from './workspace.js'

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
      const documents = ids.map(id => {
        if (typeof id !== 'string' || !/^d[a-f0-9]{32}$/.test(id)) throw Error('Invalid document ID')
        const record = db.read('$.' + id)
        return { id, ...Object.fromEntries(record.entries.map(({ key, value }) => [key, value.value])) }
      })
      return { revision: token(), workspace: validateWorkspace({ version, active, documents }) }
    }
  }
  if (patch) {
    db.transaction(tx => {
      for (const id of patch.removed) tx.delete('$.' + id)
      for (const { id, ...record } of patch.writes) {
        if (record.type) tx.set('$.' + id, record)
        else tx.set('$.' + id + '.editor', record.editor)
      }
      tx.set('$.workspace', JSON.stringify({ version: 1, active: patch.active, ids: patch.ids }))
    })
  }
  return { revision: token(), committed: !!patch }
}
