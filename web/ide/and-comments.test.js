import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkAndComments } from './checks/and-comments.mjs'
import { analyze } from './analysis.js'

const entry = process.env.AND_ROOT
  ? pathToFileURL(resolve(process.env.AND_ROOT, 'index.mjs'))
  : new URL('../../../and-core/index.mjs', import.meta.url)
const engine = existsSync(entry) ? await import(entry) : null
checkAndComments(analyze, engine?.parseAnd)
