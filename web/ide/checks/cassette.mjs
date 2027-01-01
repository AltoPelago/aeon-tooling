import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { exchange } from '../cassette-store.js'
import { documentId, changes } from '../workspace.js'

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
