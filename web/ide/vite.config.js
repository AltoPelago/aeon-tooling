import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { defineConfig } from 'vite'

export default defineConfig(async ({ mode }) => {
  const cassette = resolve(process.env.CASSETTE_ROOT || fileURLToPath(new URL('../../../cassette/', import.meta.url)))
  const dist = join(cassette, 'implementations/typescript/dist/src')
  const core = join(dist, 'core.js')
  if (!existsSync(core) && process.env.CASSETTE_ROOT) throw Error('Build the TypeScript packages in CASSETTE_ROOT first.')
  const alias = { '@altopelago/cassette/core': existsSync(core) ? core : fileURLToPath(new URL('./cassette-unavailable.js', import.meta.url)) }
  const allow = [process.cwd()]
  if (existsSync(core)) allow.push(dist)
  const andRoot = resolve(process.env.AND_ROOT || fileURLToPath(new URL('../../../and-core/', import.meta.url)))
  const andEntry = join(andRoot, 'index.mjs')
  if (!existsSync(andEntry) && process.env.AND_ROOT) throw Error('Missing ' + andEntry)
  alias['and-core'] = existsSync(andEntry) ? andEntry : fileURLToPath(new URL('./and-unavailable.js', import.meta.url))
  if (existsSync(andEntry)) allow.push(andEntry, join(andRoot, 'implementations'))
  // Load the parser alongside the editor so the first shortcut is synchronous.
  const codeSplitting = { groups: [{ name: 'and-core', test: id => id.startsWith(andRoot + '/') }] }
  const config = {
    resolve: { alias }, server: { fs: { allow } },
    build: { rolldownOptions: { output: { codeSplitting } } }
  }
  if (mode !== 'header-prose') return config
  const root = resolve(process.env.AEON_ROOT || fileURLToPath(new URL('../../../aeon/', import.meta.url)))
  const packages = join(root, 'implementations/typescript/packages')
  for (const name of ['core', 'highlight', 'lexer', 'parser', 'aes', 'annotation-stream']) {
    const dist = join(packages, name, 'dist')
    const entry = join(dist, 'index.js')
    if (!existsSync(entry)) throw new Error('Missing ' + entry + '. Build the AEON TypeScript packages or set AEON_ROOT.')
    alias['@altopelago/aeon-' + name] = entry
    allow.push(dist)
  }
  // Candidate builds can share their version number with a published release.
  const { compile } = await import(pathToFileURL(alias['@altopelago/aeon-core']).href)
  const probe = compile(':profile = "core"\nx:prose = >`Hello`', { target: mode })
  if (probe.errors.length || probe.events.at(-1)?.value.type !== 'ProseLiteral') {
    throw new Error('Rebuild AEON_ROOT with a compiler that supports header-prose.')
  }
  return {
    ...config,
    cacheDir: "node_modules/.vite-header-prose",
    optimizeDeps: { exclude: Object.keys(alias) }
  }
})
