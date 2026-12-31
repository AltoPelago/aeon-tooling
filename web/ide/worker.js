import { analyze } from './analysis.js'

// Core 0.21 uses Buffer.byteLength for its UTF-8 input limit.
globalThis.Buffer ??= { byteLength: text => new TextEncoder().encode(text).length }

self.onmessage = ({ data: { revision, source } }) => {
  try {
    self.postMessage({ revision, ...analyze(source) })
  } catch (error) {
    self.postMessage({ revision, failure: error.message })
  }
}
