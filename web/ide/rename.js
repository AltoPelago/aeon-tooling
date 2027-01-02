import { isolateHistory } from '@codemirror/commands'
import { StateEffect, StateField } from '@codemirror/state'
import { keymap, showPanel } from '@codemirror/view'

const setPrompt = StateEffect.define()
const prompt = StateField.define({
  create: () => null,
  update(value, tr) {
    if (tr.docChanged) return null
    for (const effect of tr.effects) if (effect.is(setPrompt)) return effect.value
    return value
  },
  provide: field => showPanel.from(field)
})

const cancelled = { ok: false, message: 'Rename cancelled.' }

// A prompt belongs to one revision, never to the history of a saved tab.
export function withoutRename(state) {
  return state.field(prompt, false) ? state.update({ effects: setPrompt.of(null) }).state : state
}

export function renameController(worker) {
  let serial = 0, pending

  function cancel() {
    serial++
    pending?.resolve(cancelled)
    pending = undefined
  }

  function receive({ renameId, result }) {
    if (pending && renameId === serial) {
      pending.resolve(result)
      pending = undefined
    }
  }

  function request(view, pos, newName) {
    cancel()
    if (view.state.readOnly) return Promise.resolve({ ok: false, message: 'This document is read-only.' })
    pending = Promise.withResolvers()
    worker.postMessage({ renameId: serial, source: view.state.sliceDoc(), pos, newName })
    return pending.promise
  }

  async function rename(view, newName, pos = view.state.selection.main.head) {
    if (typeof newName !== 'string') return { ok: false, message: 'Enter a name.' }
    const result = await request(view, pos, newName)
    if (!result.ok) return result
    if (view.state.readOnly) return cancelled
    const { changes, ...info } = result
    if (changes.length) view.dispatch({
      changes, annotations: isolateHistory.of('full'), userEvent: 'input.rename', scrollIntoView: true
    })
    return { ...info, newName, editCount: changes.length }
  }

  function close(view) {
    if (!view.state.field(prompt)) return false
    cancel()
    view.dispatch({ effects: setPrompt.of(null) })
    view.focus()
    return true
  }

  function panel(view, info, pos) {
    const doc = view.dom.ownerDocument
    const dom = doc.createElement('form')
    dom.className = 'aeon-rename'
    dom.setAttribute('aria-label', 'Rename binding')
    const message = doc.createElement('div')
    message.setAttribute('role', 'alert')
    const dismiss = doc.createElement('button')
    dismiss.type = 'button'
    dismiss.textContent = info.ok ? 'Cancel' : 'Close'
    dismiss.onclick = () => close(view)
    dom.onkeydown = event => {
      if (!event.isComposing && event.key === 'Escape') {
        event.preventDefault()
        close(view)
      }
    }
    if (!info.ok) {
      message.textContent = info.message
      dom.append(message, dismiss)
      return { dom, mount: () => dismiss.focus() }
    }

    const label = doc.createElement('label')
    label.textContent = 'Rename ' + info.path
    const input = doc.createElement('input')
    input.value = info.name
    input.autocomplete = 'off'
    input.spellcheck = false
    label.append(input)
    const count = doc.createElement('span')
    count.textContent = info.referenceCount + (info.referenceCount === 1 ? ' reference' : ' references')
    const submit = doc.createElement('button')
    submit.type = 'submit'
    submit.textContent = 'Rename'
    dom.append(label, count, submit, dismiss, message)
    dom.onsubmit = async event => {
      event.preventDefault()
      if (submit.disabled) return
      submit.disabled = input.readOnly = true
      const result = await rename(view, input.value, pos)
      if (result.ok) {
        if (dom.isConnected) close(view)
        else view.focus()
      } else if (dom.isConnected) {
        submit.disabled = input.readOnly = false
        message.textContent = result.message
        input.focus()
        input.select()
      }
    }
    return { dom, mount() { input.focus(); input.select() } }
  }

  async function start(view, pos = view.state.selection.main.head) {
    const info = await request(view, pos)
    if (info === cancelled) return false
    view.dispatch({ effects: setPrompt.of(view => panel(view, info, pos)) })
    return info.ok
  }

  return {
    cancel, receive, start, rename,
    prepare: (view, pos = view.state.selection.main.head) => request(view, pos),
    extensions: [prompt, keymap.of([
      { key: 'F2', run(view) { start(view); return true } },
      { key: 'Escape', run: close }
    ])]
  }
}
