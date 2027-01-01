import { CassetteCoreDb } from '@altopelago/cassette/core'
import { exchange } from './cassette-store.js'

const path = 'aeon-studio/workspace.cassette'
self.onmessage = async ({ data }) => {
  try {
    // OPFS synchronous access handles are exclusive. Release before notifying peers.
    const result = await navigator.locks.request(path, async () => {
      const db = await CassetteCoreDb.openOpfs(path)
      try {
        return exchange(db, data)
      } finally {
        db.close()
      }
    })
    self.postMessage(result)
  } catch (error) {
    self.postMessage({ error: error.message || 'Local storage unavailable' })
  }
}
