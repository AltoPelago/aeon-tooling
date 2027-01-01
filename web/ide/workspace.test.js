import test from 'node:test'
import assert from 'node:assert/strict'
import { changes, documentId, mergeWorkspace, validateWorkspace } from './workspace.js'
import { persist } from './persistence.js'

function draft(name = 'draft.aeon') {
  return { id: documentId(), name, type: 'aeon', source: 'x = {', original: '', editor: '{}' }
}

function workspace(...documents) {
  return { version: 1, active: documents[0].id, documents }
}

test('different edits combine and cursor-only changes avoid rewriting source', () => {
  const a = draft(), b = draft()
  const left = { ...a, source: 'x = 2' }
  const right = { ...b, name: 'other.aeon' }
  const base = workspace(a, b)
  const result = mergeWorkspace(base, workspace(left, b), workspace(a, right))
  assert.deepEqual(result.workspace, workspace(left, right))
  assert.equal(result.recovered, false)
  assert.deepEqual(changes(base, workspace({ ...a, editor: 'cursor' }, b)).writes, [{ id: a.id, editor: 'cursor' }])
  assert.equal(changes(base, structuredClone(base)), null)
  assert.throws(() => validateWorkspace(workspace(a, a)))
  assert.throws(() => validateWorkspace({ ...base, version: 2 }))
})

test('same-document conflicts preserve both drafts, close races preserve edits', () => {
  const a = draft(), b = draft()
  const base = workspace(a, b)
  const ours = workspace({ ...a, source: 'left' }, b)
  const theirs = workspace({ ...a, source: 'right' }, b)
  const { workspace: merged, recovered } = mergeWorkspace(base, ours, theirs)
  assert.ok(recovered)
  validateWorkspace(merged)
  assert.equal(merged.documents.find(doc => doc.id === merged.active).source, 'left')
  assert.equal(merged.documents.find(doc => doc.id === a.id).source, 'right')
  for (const [local, remote] of [[ours, workspace(b)], [workspace(b), ours]]) {
    const result = mergeWorkspace(base, local, remote)
    assert.ok(result.recovered)
    assert.ok(result.workspace.documents.some(doc => doc.source === 'left'))
  }
  assert.deepEqual(mergeWorkspace(base, workspace(b), base).workspace, workspace(b))
})

test('queued writes survive stale revisions, typing during commit and storage failure', async () => {
  const a = draft(), b = draft()
  let current = workspace(a)
  const requests = []
  const worker = { postMessage: data => requests.push(data), terminate() {} }
  const reply = data => worker.onmessage({ data })
  let label, rename = false
  const client = persist({
    worker, capture: () => current, restore: next => { current = next },
    status: text => { label = text }, editingName: () => rename
  })
  assert.equal(requests.shift().seed, current)
  reply({ revision: 'db/1', committed: true })
  await client.ready
  function edit(source) {
    current = workspace({ ...current.documents[0], source })
    client.changed()
    client.flush()
  }
  edit('first')
  edit('second')
  assert.equal(requests.length, 1)
  assert.equal(requests.shift().patch.writes[0].source, 'first')
  reply({ revision: 'db/2', committed: true })
  assert.equal(requests.shift().patch.writes[0].source, 'second')
  rename = true
  const other = { workspace: workspace({ ...a, source: 'first' }, b), revision: 'db/3' }
  reply(other)
  assert.equal(requests.length, 0)
  rename = false
  edit('third')
  assert.equal(requests.shift().revision, 'db/2')
  reply(other)
  const retry = requests.shift()
  assert.equal(retry.revision, 'db/3')
  assert.equal(retry.patch.writes[0].source, 'third')
  assert.equal(current.documents[1].id, b.id)
  reply({ revision: 'db/4', committed: true })
  assert.equal(client.unsafe(), false)
  client.sync()
  assert.equal(requests.shift().patch, null)
  reply({ error: 'quota' })
  assert.equal(client.unsafe(), true)
  assert.equal(label, 'Session only')
  assert.equal(current.documents[0].source, 'third')
})
