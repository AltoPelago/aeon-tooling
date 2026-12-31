import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { defineConfig } from 'vite'

export default defineConfig(async ({ mode }) => {
  if (mode !== 'header-prose') return {}
  const root = resolve(process.env.AEON_ROOT || fileURLToPath(new URL('../../../aeon/', import.meta.url)))
  const packages = join(root, 'implementations/typescript/packages')
  const alias = {}
  const allow = [process.cwd()]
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
    resolve: { alias },
    cacheDir: "node_modules/.vite-header-prose",
    server: { fs: { allow } },
    optimizeDeps: { exclude: Object.keys(alias) }
  }
})
