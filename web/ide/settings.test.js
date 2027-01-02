import { test } from 'node:test'
import assert from 'node:assert/strict'
import { capabilityDefaults, capabilitiesWith, validateTheme } from './settings.js'

test('partial capability updates preserve independent choices and immutable defaults', () => {
  const initial = capabilitiesWith(capabilityDefaults, { hover: false, rename: false })
  const updated = capabilitiesWith(initial, { hover: true })
  assert.equal(updated.hover, true)
  assert.equal(updated.rename, false)
  assert.equal(initial.hover, false)
  assert.equal(capabilityDefaults.rename, true)
  assert.throws(() => { updated.rename = true }, TypeError)
})

test('invalid settings fail before any part of a patch is applied', () => {
  for (const patch of [{ hover: false, renamed: true }, { hover: 0 }, { constructor: true }])
    assert.throws(() => capabilitiesWith(capabilityDefaults, patch), TypeError)
  assert.equal(capabilityDefaults.hover, true)
  for (const name of ['system', 'light', 'dark']) assert.equal(validateTheme(name), name)
  assert.throws(() => validateTheme('other'), RangeError)
})
