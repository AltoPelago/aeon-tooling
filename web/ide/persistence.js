import { changes, mergeWorkspace } from './workspace.js'

// One request at a time. Acknowledgements advance only the snapshot actually
// sent, so typing during a commit stays pending until the next one succeeds.
export function persist({ capture, restore, status, worker, channel, editingName, createBlank }) {
  let base, revision, sent, timer, deadline, timeout
  let writing = false, pending = false, refresh = false, stopped = false, recovered = false
  const ready = Promise.withResolvers()

  function stop(reason) {
    stopped = true
    clearTimeout(timer)
    clearTimeout(deadline)
    clearTimeout(timeout)
    worker.terminate()
    channel?.close()
    status('Session only', reason + ' Download your work before leaving.')
    ready.resolve()
  }

  function flush() {
    if (stopped || sent || !base) return
    clearTimeout(timer)
    clearTimeout(deadline)
    deadline = null
    if (!pending && !refresh) return
    try {
      const local = pending ? capture() : base
      const patch = pending ? changes(base, local) : null
      pending = false
      if (!patch && !refresh) return saved()
      refresh = false
      send(local, { revision, patch })
    } catch (error) {
      stop(error.message)
    }
  }

  function saved() {
    status(recovered ? 'Conflict preserved' : 'Saved locally',
      (recovered ? 'Review the open documents. ' : '') + 'Cassette · browser storage · revision ' + revision.split('/')[1])
  }

  function send(local, message) {
    writing = !!message.patch
    sent = local
    timeout = setTimeout(() => stop('Cassette timed out.'), 15000)
    worker.postMessage(message)
  }

  function changed() {
    if (stopped || !base) return
    pending = true
    status('Saving…', 'Saving this workspace in Cassette')
    clearTimeout(timer)
    timer = setTimeout(flush, 350)
    deadline ??= setTimeout(flush, 2000)
  }

  worker.onerror = () => stop('Cassette worker failed.')
  worker.onmessage = ({ data }) => {
    clearTimeout(timeout)
    if (data.error) return stop(data.error)
    try {
      // Never replace an input while the user is still editing its name.
      // Retry against the old revision once Enter, Escape or blur finishes.
      if (data.workspace && base && editingName()) {
        pending ||= writing
        refresh = true
        sent = null
        return
      }
      revision = data.revision
      if (data.workspace) {
        const local = base && capture()
        const next = local ? mergeWorkspace(base, local, data.workspace, createBlank) : { workspace: data.workspace }
        base = next.baseline ?? data.workspace
        recovered ||= next.recovered
        if (!local || changes(local, next.workspace)) restore(next.workspace)
        // A peer refresh alone must not write back our cursor or steal focus.
        if (writing) pending = true
      } else if (data.committed) {
        base = sent
        channel?.postMessage(revision)
      }
      sent = null
      ready.resolve()
      if (pending || refresh) flush()
      else saved()
    } catch (error) {
      stop(error.message)
    }
  }

  function sync() {
    if (!base || stopped) return
    refresh = true
    flush()
  }
  if (channel) channel.onmessage = () => {
    if (base) sync()
    else refresh = true
  }
  const seed = capture()
  send(seed, { seed })
  function unsafe(sessionDirty = true) {
    // A persisted draft can differ from the original file even when the user
    // has just undone all edits. Protect the pending write in either direction.
    return pending || !!(sent && writing) || (stopped && sessionDirty)
  }
  return { ready: ready.promise, changed, flush, sync, unsafe }
}
