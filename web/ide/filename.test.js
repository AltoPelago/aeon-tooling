import test from 'node:test'
import assert from 'node:assert/strict'
import { downloadName, renameFile } from './filename.js'

test('renaming keeps the displayed name and download name in sync', () => {
  for (const [input, expected] of [
    ['  Flight plan  ', 'Flight plan.aeon'],
    ['version.2.aeon', 'version.2.aeon'],
    ['Δ.AEON', 'Δ.AEON']
  ]) {
    const name = renameFile(input, 'untitled.aeon')
    assert.equal(name, expected)
    assert.equal(downloadName(name), expected)
  }
})

test('empty names and paths preserve the existing name', () => {
  for (const input of ['', '   ', '.aeon', '..', 'a/b', 'a\\b']) {
    assert.equal(renameFile(input, 'mission.aeon'), 'mission.aeon')
  }
})
