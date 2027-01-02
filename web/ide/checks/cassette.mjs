import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { exchange } from '../cassette-store.js'
import { documentId, changes, mergeWorkspace } from '../workspace.js'

const root = process.env.CASSETTE_ROOT || '../../../cassette'
const { CassetteCoreDb } = await import(pathToFileURL(resolve(root, 'implementations/typescript/dist/src/core.js')))

test('Cassette reopens drafts, rejects stale writes and removes closed records atomically', () => {
  let db = CassetteCoreDb.openMemory()
  const a = { id: documentId(), name: 'draft.aeon', source: 'x = {\n  // 🪐', original: '', type: 'aeon', editor: '{}' }
  const b = { ...a, id: documentId(), source: 'other = 2' }
  const seed = { version: 1, documents: [a, b], active: a.id }
  const first = exchange(db, { seed })
  const image = db.backupBytes()
  db.close()
  db = CassetteCoreDb.openMemory(image)
  try {
    const reopened = exchange(db, { seed })
    assert.deepEqual(reopened.workspace, seed)
    const next = { ...seed, documents: [{ ...b, editor: 'cursor' }], active: b.id }
    const request = { revision: reopened.revision, patch: changes(seed, next) }
    const revision = db.revision
    assert.ok(exchange(db, request).committed)
    assert.equal(db.revision, revision + 1n)
    assert.equal(db.read('$.' + a.id), undefined)
    assert.deepEqual(exchange(db, request).workspace, next)
    assert.equal(db.revision, revision + 1n)
    assert.ok(first.committed)
    db.verify()
  } finally {
    db.close()
  }
})

test('leading BOMs and isolated UTF-16 units survive saves, metadata updates and reopen', () => {
  const db = CassetteCoreDb.openMemory()
  const documents = ['\ufeff', '\ufeff\ufefftitle', 'a\ud800b', '\udc00', '🌕', 'e\u0301', 'plain'].map(text => ({
    id: documentId(), name: text + '.aeon', type: 'aeon', source: text, original: text, editor: '{}'
  }))
  const seed = { version: 1, active: documents[0].id, documents }
  try {
    const { revision } = exchange(db, { seed })
    const next = { ...seed, documents: documents.map(doc => ({ ...doc, editor: '{"scrollTop":3}' })) }
    exchange(db, { revision, patch: changes(seed, next) })
    const reopened = CassetteCoreDb.openMemory(db.backupBytes())
    try {
      assert.deepEqual(exchange(reopened, {}).workspace, next)
      assert.equal(reopened.read('$.' + documents.at(-1).id + '.source').value, 'plain')
    } finally {
      reopened.close()
    }
  } finally {
    db.close()
  }
})

test('CodeMirror can restore a draft with a terminal cursor after a leading BOM', async () => {
  const { DocumentTabs } = await import('../tabs.js')
  const { editorSetup } = await import('../editor-setup.js')
  const view = { scrollDOM: { scrollTo() {} }, setState(state) { this.state = state } }
  const editor = { view, extensions: editorSetup, setState: state => view.setState(state) }
  const tabs = new DocumentTabs(editor)
  tabs.select(tabs.add())
  const seed = tabs.capture()
  const db = CassetteCoreDb.openMemory()
  try {
    const { revision } = exchange(db, { seed })
    view.state = view.state.update({ changes: { from: 0, insert: '\uFEFFok' }, selection: { anchor: 3 } }).state
    exchange(db, { revision, patch: changes(seed, tabs.capture()) })
    const fresh = new DocumentTabs(editor)
    const reopened = CassetteCoreDb.openMemory(db.backupBytes())
    try {
      fresh.select(fresh.restore(exchange(reopened, {}).workspace))
    } finally {
      reopened.close()
    }
    assert.equal(view.state.sliceDoc(), '\uFEFFok')
    assert.equal(view.state.selection.main.head, 3)
  } finally {
    db.close()
  }
})

test('reject duplicate manifest IDs before reading any draft', () => {
  const active = documentId()
  const db = {
    read(path) {
      assert.equal(path, '$.workspace')
      return { value: JSON.stringify({ version: 1, active, ids: [active, active] }) }
    }
  }
  assert.throws(() => exchange(db, {}), /Invalid workspace manifest/)
})

test('a rename in either window preserves unrelated cursor changes', () => {
  const db = CassetteCoreDb.openMemory()
  const a = { id: documentId(), name: 'a', type: 'aeon', source: 'abc', original: '', editor: 'local' }
  const wrap = doc => ({ version: 1, active: a.id, documents: [doc] })
  const base = wrap(a)
  const peer = { ...a, name: '\uFEFFpeer', editor: 'peer' }
  try {
    const { revision } = exchange(db, { seed: wrap(peer) })
    const { baseline, workspace } = mergeWorkspace(base, base, wrap(peer))
    assert.equal(workspace.documents[0].editor, 'local')
    assert.equal(changes(baseline, workspace), null)
    const renamed = wrap({ ...workspace.documents[0], name: 'mine' })
    const saved = exchange(db, { revision, patch: changes(baseline, renamed) })
    assert.deepEqual(exchange(db, {}).workspace, wrap({ ...peer, name: 'mine' }))
    const moved = wrap({ ...peer, name: '\uFEFFmine', editor: 'moved' })
    exchange(db, { revision: saved.revision, patch: changes(renamed, moved) })
    assert.deepEqual(exchange(db, {}).workspace, moved)
  } finally {
    db.close()
  }
})
