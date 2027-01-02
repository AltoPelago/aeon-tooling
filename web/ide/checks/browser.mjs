import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

// Exercise the production module under a nested URL, without Studio's DOM,
// CSS, workspace storage, keyboard shortcuts or application bundle.
async function embedded(page, url) {
  await page.route('**/host.html', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="stylesheet" href="/editor/aeon-editor.css">
      <button id="before">Before</button><div id="a"></div>
      <button id="after">After</button><div id="b"></div>
      <script type="module">
        import { createEditor } from '/editor/aeon-editor.js'
        window.changes = []
        window.first = createEditor({
          parent: document.querySelector('#a'), label: 'First', value: 'alpha = 1',
          onBreadcrumbs: trail => { window.trail = trail },
          onChange: text => changes.push(text)
        })
        window.second = createEditor({
          parent: document.querySelector('#b'), value: 'beta = 2', hover: false,
          theme: 'dark', capabilities: { activeLine: false },
          onQuickFixes: fixes => { window.hostFixes = fixes },
          onReferences: result => { window.hostResults = result }
        })
      </script>`
  }))
  await page.goto(url + 'host.html')
  await page.waitForFunction(() => window.first?.getOutline()[0]?.name === 'alpha' &&
    window.second?.getOutline()[0]?.name === 'beta')
  const input = page.getByRole('textbox', { name: 'First' })
  const press = key => page.keyboard.press(key)
  await input.focus()
  await press('Tab')
  assert.equal(await page.evaluate(() => first.getValue()), '  alpha = 1')
  assert.deepEqual(await page.evaluate(() => changes), ['  alpha = 1'])
  await press('Escape')
  // Longer than CodeMirror's default temporary focus mode.
  await new Promise(resolve => setTimeout(resolve, 2100))
  await press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'after')
  await press('Shift+Tab')
  await press('Tab')
  assert.equal(await page.evaluate(() => first.getValue()), '    alpha = 1')
  await press('Escape')
  await press('Shift+Tab')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'before')
  await press('Tab')
  await press('Escape')
  await press('ArrowLeft')
  await press('Tab')
  assert.equal(await page.evaluate(() => first.getValue()), '      alpha = 1')
  await page.evaluate(() => first.undo())
  assert.equal(await page.evaluate(() => first.getValue()), '    alpha = 1')
  await page.evaluate(() => first.redo())
  assert.equal(await page.evaluate(() => first.getValue()), '      alpha = 1')
  assert.equal(await page.evaluate(() => second.getValue()), 'beta = 2')

  await page.evaluate(() => first.setValue('bad = {'))
  await page.waitForFunction(() => first.getDiagnostics().length > 0)
  assert.deepEqual(await page.evaluate(() => second.getDiagnostics()), [])
  await page.evaluate(() => {
    first.setValue('old = 1')
    first.setValue('newName = 2\n//# | Name | Age |\n//# | --- | --- |\n//# | Ada | 36 |')
  })
  await page.waitForFunction(() => first.getOutline()[0]?.name === 'newName')
  await page.locator('#a .nd-table-head').waitFor()
  const heights = () => page.locator('#a .cm-line').evaluateAll(lines => lines.map(l => l.getBoundingClientRect().height))
  const rendered = await heights()
  await page.evaluate(() => {
    first.focus()
    first.view.dispatch({ selection: { anchor: first.getValue().indexOf('Ada') } })
  })
  assert.deepEqual(await heights(), rendered)
  assert.equal(await page.locator('#a .nd-table-head').count(), 0)
  await press('Tab')
  assert.equal(await page.evaluate(() => first.getSelection().main.head), await page.evaluate(() => first.getValue().indexOf('36')))
  await press('Escape')
  await press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'after')
  await hoverChecks(page)
  await navigationChecks(page)
  await renameChecks(page)
  await quickFixChecks(page)
  await formatChecks(page)
  await selectionChecks(page)
  await breadcrumbChecks(page)
  await moveChecks(page)
  await settingChecks(page)
  await page.evaluate(() => {
    first.setValue('unfinished = ')
    first.destroy()
    second.setValue('remaining = 3')
  })
  await page.waitForFunction(() => second.getOutline()[0]?.name === 'remaining')
  assert.equal(await page.locator('.aeon-editor').count(), 1)
  await page.evaluate(() => second.destroy())
}

async function hoverChecks(page) {
  const source = 'name:string = "<b>Ada</b>"\ncopy = ~name\np = ~>name'
  await page.evaluate(doc => {
    first.setValue(doc)
    first.focus()
  }, source)
  await page.waitForFunction(() => first.getHover()?.type === 'string')
  const card = page.locator('#a .aeon-hover')
  const move = async pos => {
    const point = await page.evaluate(pos => {
      const { left, right, top, bottom } = first.view.coordsForChar(pos)
      return { x: (left + right) / 2, y: (top + bottom) / 2 }
    }, pos)
    await page.mouse.move(point.x, point.y)
    await card.waitFor()
  }
  await move(1)
  assert.equal(await card.locator('b').textContent(), '$.name')
  assert.equal(await card.locator('code').textContent(), '"<b>Ada</b>"')
  assert.equal(await card.locator('code b').count(), 0)
  assert.match(await card.textContent(), /Declared string.*2 references/)
  await page.mouse.move(0, 0)
  await card.waitFor({ state: 'hidden' })
  await move(source.indexOf('Ada'))
  assert.equal(await card.locator('b').textContent(), '$.name')
  await page.mouse.move(0, 0)
  await card.waitFor({ state: 'hidden' })
  await move(source.indexOf('~>') + 2)
  assert.equal(await card.locator('b').textContent(), 'Pointer to $.name')
  await page.mouse.move(0, 0)
  await card.waitFor({ state: 'hidden' })
  await page.evaluate(() => first.view.dispatch({ selection: { anchor: first.getValue().indexOf('~') } }))
  await page.keyboard.press('Shift+F1')
  assert.equal(await card.locator('b').textContent(), 'Clone of $.name')
  await page.keyboard.press('Escape')
  await card.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => first.getValue()), source)
  await page.keyboard.press('Shift+F1')
  await card.waitFor()
  await page.evaluate(() => first.view.dispatch({ changes: { from: 0, insert: ' ' } }))
  assert.equal(await card.count(), 0)
  assert.equal(await page.evaluate(() => first.getHover()), null)
  assert.equal(await page.evaluate(() => second.getHover(0).path), '$.beta')
  await page.evaluate(() => second.focus())
  await page.keyboard.press('Shift+F1')
  assert.equal(await page.locator('#b .aeon-hover').count(), 0)
}

async function navigationChecks(page) {
  const source = 'root = {\n  name = "Ada"\n}\nx = ~root.name\ny = ~>root.name'
  const key = source.indexOf('name')
  await page.evaluate(source => {
    first.setValue(source)
    second.setValue('root = 2\ncopy = ~root')
    first.focus()
    first.view.dispatch({ selection: { anchor: source.length } })
  }, source)
  await page.keyboard.press('F12')
  await page.waitForFunction(pos => first.getSelection().main.head === pos, key)
  assert.equal(await page.evaluate(() => first.getDefinition().line), 2)
  assert.equal(await page.locator('#a .aeon-definition').textContent(), 'name')
  assert.equal(await page.locator('#a .cm-line:has(.aeon-reference)').count(), 2)
  assert.deepEqual(await page.evaluate(() => first.findReferences().map(r => [r.line, r.column, r.kind])),
    [[4, 5, 'clone'], [5, 5, 'pointer']])
  await page.keyboard.press('Shift+F12')
  const rows = page.locator('#a .aeon-references > button')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 3)
  await rows.nth(1).click()
  assert.equal(await page.evaluate(() => first.getSelection().main.head), source.indexOf('~'))
  await page.keyboard.press('Escape')
  assert.equal(await rows.count(), 0)
  const modifier = await page.evaluate(() => /Mac/.test(navigator.platform) ? 'Meta' : 'Control')
  const point = await page.evaluate(() => {
    first.view.dispatch({ selection: { anchor: 0 } })
    const { left, top, bottom } = first.view.coordsAtPos(first.getValue().length - 2)
    return { x: left, y: (top + bottom) / 2 }
  })
  await page.keyboard.down(modifier)
  await page.mouse.click(point.x, point.y)
  await page.keyboard.up(modifier)
  assert.equal(await page.evaluate(() => first.getSelection().main.head), key)
  await page.waitForFunction(() => second.findReferences(0).length === 1)
  await page.evaluate(() => second.showReferences(0))
  assert.equal(await page.evaluate(() => hostResults.path), '$.root')
  assert.equal(await page.locator('#b .aeon-references').count(), 0)
  assert.equal(await page.evaluate(() => first.getValue()), source)
  await page.evaluate(() => {
    first.showReferences()
    first.view.dispatch({ changes: { from: 0, insert: ' ' } })
  })
  assert.equal(await rows.count(), 0)
  assert.equal(await page.evaluate(() => first.getDefinition()), null)
}

async function renameChecks(page) {
  const source = 'root = { name = "Ada", age = 1 }\ncopy = ~root.name\np = ~>root.name'
  const pos = source.lastIndexOf('name')
  await page.evaluate(({ source, pos }) => {
    first.setValue(source)
    first.focus()
    first.view.dispatch({ selection: { anchor: pos } })
  }, { source, pos })
  const press = key => page.keyboard.press(key)
  const input = page.locator('#a .aeon-rename input')
  await press('F2')
  await input.waitFor()
  assert.equal(await input.inputValue(), 'name')
  assert.equal(await page.locator('#a .aeon-rename span').textContent(), '2 references')
  await input.fill('age')
  await press('Enter')
  await page.locator('#a .aeon-rename [role=alert]').waitFor()
  assert.equal(await page.evaluate(() => first.getValue()), source)
  await input.fill('title')
  await press('Enter')
  await input.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => first.getValue()), source.replaceAll('name', 'title'))
  await page.waitForFunction(() => first.findReferences(first.getValue().indexOf('title')).length === 2)
  await page.evaluate(() => first.undo())
  assert.equal(await page.evaluate(() => first.getValue()), source)
  await press('F2')
  await input.waitFor()
  await input.fill('discard')
  await press('Escape')
  assert.equal(await page.evaluate(() => first.getValue()), source)
  assert.equal(await page.evaluate(async () => (await first.prepareRename(1)).referenceCount), 2)
  const result = await page.evaluate(() => first.rename('person', 1))
  assert.equal(result.editCount, 3)
  assert.equal(await page.evaluate(() => first.getValue()), source.replaceAll('root', 'person'))
  assert.equal(await page.evaluate(() => second.getValue()), 'root = 2\ncopy = ~root')
  const stale = await page.evaluate(() => {
    const request = first.rename('ignored', 0)
    first.setValue('newDoc = 1')
    return request
  })
  assert.equal(stale.ok, false)
  assert.equal(await page.evaluate(() => first.getValue()), 'newDoc = 1')
}

async function quickFixChecks(page) {
  const source = 'count:int32 = "42" // keep'
  await page.evaluate(doc => {
    first.setValue(doc)
    first.focus()
    second.setValue(doc)
  }, source)
  const press = key => page.keyboard.press(key)
  const shortcut = process.platform === 'darwin' ? 'Meta+.' : 'Control+.'
  const buttons = page.locator('#a .aeon-fixes > button')
  await press(shortcut)
  await buttons.first().waitFor()
  assert.deepEqual(await buttons.allTextContents(), ['Use unquoted 42', 'Change datatype to :string'])
  await press('ArrowDown')
  await press('Enter')
  assert.equal(await page.evaluate(() => first.getValue()), 'count:string = "42" // keep')
  await page.evaluate(() => first.undo())
  assert.equal(await page.evaluate(() => first.getValue()), source)
  await page.evaluate(() => second.showQuickFixes())
  assert.equal(await page.evaluate(() => hostFixes.length), 2)
  assert.equal(await page.locator('#b .aeon-fixes').count(), 0)
  assert.equal(await page.evaluate(() => first.applyQuickFix(hostFixes[0])), false)
  assert.equal(await page.evaluate(() => second.applyQuickFix(hostFixes[0])), true)
  assert.equal(await page.evaluate(() => second.applyQuickFix(hostFixes[1])), false)
  assert.equal(await page.evaluate(() => second.getValue()), 'count:int32 = 42 // keep')
  const old = await page.evaluate(async () => {
    const [fix] = await first.getQuickFixes(0)
    first.setValue('a = 1')
    return first.applyQuickFix(fix)
  })
  assert.equal(old, false)
  await page.evaluate(() => {
    first.setValue('a = [1,2')
    first.focus()
  })
  await page.waitForFunction(() => first.getDiagnostics()[0]?.hasQuickFix)
  await page.locator('#a .cm-lint-marker-error').first().hover()
  await page.locator('#a .cm-diagnosticAction').first().click()
  await buttons.first().waitFor()
  await press('Escape')
  assert.equal(await page.evaluate(() => first.getValue()), 'a = [1,2')
  await press(shortcut)
  await buttons.first().click()
  assert.equal(await page.evaluate(() => first.getValue()), 'a = [1,2]')
  const closer = await page.evaluate(async () => {
    first.setValue('a = {\n  b = 1')
    return first.getQuickFixes(first.getValue().length)
  })
  assert.equal(closer[0].insert, '}')
}

async function studio(page, url) {
  await page.goto(url)
  await page.waitForFunction(() => !document.body.inert && document.querySelector('#outline button'))
  const crumbs = page.locator('#breadcrumbs button')
  await page.locator('.cm-line').filter({ hasText: 'name:string' }).click()
  await page.locator('#breadcrumbs [aria-current]').filter({ hasText: 'name' }).waitFor({ timeout: 3000 })
  assert.deepEqual(await crumbs.allTextContents(), ['mission', 'name'])
  await crumbs.first().focus()
  await page.keyboard.press('Enter')
  assert.deepEqual(await crumbs.allTextContents(), ['mission'])
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('cm-content')), true)
  // The sample document contains callsign = ~mission.name in both grammars.
  const callsign = page.locator('.cm-line').filter({ hasText: 'callsign =' })
  await callsign.click()
  await page.keyboard.press('End')
  await page.locator('.aeon-reference').first().waitFor()
  await page.locator('.cm-line').filter({ hasText: 'mission = {' }).click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+[' : 'Control+Shift+[')
  await page.locator('.cm-foldPlaceholder').first().waitFor()
  await callsign.click()
  await page.keyboard.press('End')
  await page.keyboard.press(selectionKey(true))
  await page.waitForFunction(() => window.getSelection().toString() === 'name', null, { timeout: 3000 })
  await page.keyboard.press(selectionKey(false))
  await page.waitForFunction(() => window.getSelection().isCollapsed)
  await page.keyboard.press('F12')
  await page.locator('.cm-activeLine .aeon-definition').waitFor()
  assert.equal(await page.locator('.cm-activeLine .aeon-definition').textContent(), 'name')
  await page.keyboard.press('Shift+F1')
  assert.equal(await page.locator('.aeon-hover code').textContent(), '"Aurora"')
  await page.keyboard.press('Escape')
  await page.keyboard.press('F2')
  const binding = page.locator('.aeon-rename input')
  await binding.fill('title')
  await page.keyboard.press('Enter')
  await binding.waitFor({ state: 'hidden' })
  assert.match(await callsign.textContent(), /~mission.title/)
  await page.keyboard.press('Shift+F12')
  await page.locator('.aeon-references').waitFor()
  await page.locator('#new').click()
  assert.equal(await page.locator('.aeon-references').count(), 0)
  await page.keyboard.type('foo = ')
  await page.locator('.cm-tooltip-autocomplete').waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'collapse')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.insertText('TRUE')
  await page.locator('#results .quick-fix').click()
  await page.locator('.aeon-fixes > button').filter({ hasText: 'Use true' }).click()
  assert.equal(await page.locator('.cm-content').innerText(), 'foo = true')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  await page.keyboard.insertText('one=1\ntwo=2')
  await page.locator('#move-up').click()
  await page.waitForFunction(() => document.querySelector('.cm-content').innerText === 'two=2\none=1', null, { timeout: 3000 })
  await page.locator('#move-down').click()
  await page.waitForFunction(() => document.querySelector('.cm-content').innerText === 'one=1\ntwo=2', null, { timeout: 3000 })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  await page.keyboard.insertText('untouched=1\nfoo=123')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+ArrowLeft' : 'Shift+Home')
  await page.locator('#format').click()
  await page.waitForFunction(() => document.querySelector('.cm-content').innerText === 'untouched=1\nfoo = 123')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  await page.keyboard.insertText('foo=123')
  await page.locator('#format').click()
  await page.waitForFunction(() => document.querySelector('.cm-content').innerText === 'foo = 123')
  await page.waitForFunction(() => document.querySelector('#outline button span')?.textContent === 'foo')
  await page.locator('.filename').first().click()
  await page.locator('.filename').last().click()
  assert.equal(await page.locator('.cm-content').innerText(), 'foo = 123')
  await page.locator('.filename').last().focus()
  await page.keyboard.press('F2')
  await page.locator('.rename:visible').fill('draft.aeon')
  await page.keyboard.press('Enter')
  assert.equal(await page.title(), 'draft.aeon · AEON Studio')
  await page.waitForFunction(() => document.querySelector('#storage').textContent === 'Saved locally')
  await page.reload()
  await page.waitForFunction(() => !document.body.inert && document.title === 'draft.aeon · AEON Studio')
  assert.equal(await page.locator('.cm-content').innerText(), 'foo = 123')
  assert.equal(await page.locator('.filename').count(), 2)
}

const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error) })
  const url = server.resolvedUrls.local[0]
  await embedded(page, url)
  await studio(page, url)
  await studioSettings(page)
  assert.deepEqual(errors, [])
  console.log('Embedded editors and Studio passed')
} finally {
  await browser?.close()
  await server.close()
}

async function formatChecks(page) {
  const source = 'a=1\nb=2'
  const other = await page.evaluate(() => second.getValue())
  assert.equal(await page.evaluate(async source => {
    first.setValue(source)
    first.focus()
    return (await first.formatSelection()).ok
  }, source), false)
  await page.evaluate(() => first.view.dispatch({ selection: { anchor: 7, head: 4 } }))
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  await page.keyboard.press(mod + '+k')
  await page.keyboard.press(mod + '+f')
  await page.waitForFunction(() => first.getValue() === 'a=1\nb = 2', null, { timeout: 3000 })
  assert.deepEqual(await page.evaluate(() => {
    const { anchor, head } = first.getSelection().main
    first.undo()
    return [anchor, head, first.getValue()]
  }), [9, 4, source])
  await page.keyboard.press('Alt+Shift+f')
  await page.waitForFunction(() => first.getValue() === 'a = 1\nb = 2', null, { timeout: 3000 })
  assert.deepEqual(await page.evaluate(() => first.formatDocument()), { ok: true, editCount: 0 })
  assert.equal(await page.evaluate(() => second.getValue()), other)
  assert.equal(await page.evaluate(async source => {
    first.setValue(source)
    const stale = first.formatDocument()
    first.setValue('replacement=42')
    return (await stale).ok
  }, source), false)
  assert.equal(await page.evaluate(() => first.getValue()), 'replacement=42')
}

function selectionKey(grow) {
  const modifier = process.platform === 'darwin' ? 'Control+Shift+Meta' : 'Shift+Alt'
  return modifier + (grow ? '+ArrowRight' : '+ArrowLeft')
}

async function selectionChecks(page) {
  const original = await page.evaluate(() => {
    first.setValue('root = { tags = ["hello world", "next"] }')
    first.view.dispatch({ selection: { anchor: 20 } })
    first.focus()
    return [first.getValue(), second.getSelection().toJSON(), changes.length]
  })
  await page.keyboard.press(selectionKey(true))
  await page.waitForFunction(() => first.getSelection().main.from === 18 && first.getSelection().main.to === 23,
    null, { timeout: 3000 })
  assert.equal(await page.evaluate(() => first.expandSelection()), true)
  assert.equal(await page.evaluate(() => first.getSelection().main.to), 29)
  await page.keyboard.press(selectionKey(false))
  assert.equal(await page.evaluate(() => first.getSelection().main.to), 23)
  assert.equal(await page.evaluate(() => first.shrinkSelection()), true)
  assert.equal(await page.evaluate(() => first.getSelection().main.head), 20)
  assert.equal(await page.evaluate(() => first.shrinkSelection()), false)
  assert.deepEqual(await page.evaluate(() => [first.getValue(), second.getSelection().toJSON(), changes.length]), original)
  assert.equal(await page.evaluate(async () => {
    first.setValue('a = 1')
    const stale = first.expandSelection()
    first.setValue('replacement = 2')
    return await stale
  }), false)
  assert.equal(await page.evaluate(() => first.getSelection().main.empty), true)
}

async function breadcrumbChecks(page) {
  await page.evaluate(() => second.setValue('beta=2'))
  await page.waitForFunction(() => second.getBreadcrumbs()[0]?.label === 'beta')
  await page.evaluate(() => first.setValue('root = { tags = ["hello", "next"] }'))
  await page.waitForFunction(() => first.getBreadcrumbs()[0]?.label === 'root')
  assert.deepEqual(await page.evaluate(() => {
    first.view.dispatch({ selection: { anchor: first.getValue().indexOf('next') } })
    return trail.map(c => c.label)
  }), ['root', 'tags', '[1]'])
  assert.equal(await page.evaluate(() => first.getBreadcrumbs(0)[0].path), '$.root')
  assert.equal(await page.evaluate(() => first.getBreadcrumbs().at(-1).path), '$.root.tags[1]')
  assert.deepEqual(await page.evaluate(() => {
    first.view.dispatch({ changes: { from: 0, to: 4, insert: 'newRoot' } })
    return [trail, first.getBreadcrumbs()]
  }), [[], []])
  await page.waitForFunction(() => trail.at(-1)?.path === '$.newRoot.tags[1]')
  assert.deepEqual(await page.evaluate(() => {
    const old = first.view.state
    first.setValue('other=0')
    const cleared = trail.length === 0 && !first.getBreadcrumbs().length
    first.setState(old)
    return [cleared, first.getBreadcrumbs(), second.getBreadcrumbs(0)[0]?.label]
  }), [true, [], 'beta'])
  await page.waitForFunction(() => trail.at(-1)?.path === '$.newRoot.tags[1]')
}

async function moveChecks(page) {
  const doc = 'root = {\n  one = 1\n  two = 2\n}\nend = 3'
  const moved = 'end = 3\nroot = {\n  one = 1\n  two = 2\n}'
  const other = await page.evaluate(doc => {
    first.setValue(doc)
    first.view.dispatch({ selection: { anchor: 4, head: 0 } })
    first.focus()
    return second.getValue()
  }, doc)
  const prefix = process.platform === 'darwin' ? 'Meta+k' : 'Control+k'
  await page.keyboard.press(prefix)
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(expected => first.getValue() === expected, moved, { timeout: 3000 })
  assert.deepEqual(await page.evaluate(() => {
    const { anchor, head } = first.getSelection().main
    first.undo()
    return [anchor, head, first.getValue()]
  }), [12, 8, doc])
  assert.deepEqual(await page.evaluate(() => {
    first.redo()
    const { anchor, head } = first.getSelection().main
    return [anchor, head, first.getValue()]
  }), [12, 8, moved])
  await page.keyboard.press(prefix)
  await page.keyboard.press('ArrowUp')
  await page.waitForFunction(expected => first.getValue() === expected, doc, { timeout: 3000 })
  assert.equal(await page.evaluate(() => second.getValue()), other)
  assert.equal(await page.evaluate(async () => (await first.moveStructureUp()).ok), false)
  assert.equal(await page.evaluate(async () => (await first.moveStructureDown()).ok), true)
  assert.equal(await page.evaluate(async () => {
    const pending = first.moveStructureUp()
    first.setValue('replacement = 1')
    return (await pending).cancelled
  }), true)
  assert.equal(await page.evaluate(() => first.getValue()), 'replacement = 1')
}

async function settingChecks(page) {
  const theme = id => page.locator('#' + id + ' .aeon-editor').getAttribute('data-aeon-theme')
  await page.emulateMedia({ colorScheme: 'light' })
  assert.equal(await theme('b'), 'dark')
  assert.equal(await page.locator('#b .cm-activeLine').count(), 0)
  const doc = 'alpha=1\ncopy=~alpha\n//# [* strong]'
  await page.evaluate(doc => {
    first.setValue(doc)
    first.setTheme('system')
    second.setTheme('dark')
    first.focus()
  }, doc)
  await page.waitForFunction(() => first.getDefinition(0)?.from === 0)
  assert.equal(await theme('a'), 'light')
  assert.equal(await theme('b'), 'dark')
  const color = selector => page.locator(selector).first().evaluate(el => getComputedStyle(el).backgroundColor)
  assert.notEqual(await color('#a .aeon-editor'), await color('#b .aeon-editor'))
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(() => first.view.dom.dataset.aeonTheme === 'dark')
  assert.equal(await color('#a .aeon-editor'), await color('#b .aeon-editor'))
  assert.equal(await page.locator('#a .nd-strong').count(), 1)
  await page.evaluate(() => first.setCapabilities({ docCommentPreview: false }))
  assert.equal(await page.locator('#a .nd-strong').count(), 0)
  await page.evaluate(() => first.setCapabilities({ docCommentPreview: true }))
  assert.equal(await page.locator('#a .nd-strong').count(), 1)
  assert.equal((await page.locator('#a .aeon-reference').allTextContents()).join(''), '~alpha')
  const result = await page.evaluate(async () => {
    const pending = first.formatDocument()
    window.savedState = first.view.state
    first.setCapabilities(Object.fromEntries(Object.keys(first.getCapabilities()).map(name => [name, false])))
    return [(await pending).cancelled, first.view.state.readOnly, first.suggest(), first.goToDefinition(),
      first.showReferences(), await first.expandSelection(), (await first.rename('newName')).ok,
      (await first.formatDocument()).ok, (await first.moveStructureDown()).ok, first.getBreadcrumbs(),
      first.getHover(0)?.path, first.getDefinition(0)?.from, second.getCapabilities().lineNumbers]
  })
  assert.deepEqual(result, [true, true, false, false, false, false, false, false, false, [], '$.alpha', 0, true])
  assert.equal(await page.locator('#a :is(.cm-lineNumbers,.cm-activeLine,.aeon-reference,.nd-strong,.cm-gutter-lint)').count(), 0)
  await page.evaluate(() => first.focus())
  await page.keyboard.press('F2')
  await page.keyboard.press('Shift+F1')
  await page.keyboard.type('a')
  assert.equal(await page.locator('#a :is(.aeon-rename,.aeon-hover)').count(), 0)
  assert.equal(await page.evaluate(() => first.getValue()), doc)
  await page.evaluate(() => {
    first.setTheme('light')
    first.setValue('count:int32 = "42"')
    first.setCapabilities({ editable: true })
  })
  await page.waitForFunction(() => first.getDiagnostics().length > 0)
  assert.equal(await page.locator('#a .cm-lintRange').count(), 0)
  assert.equal(await page.evaluate(() => first.getDiagnostics().some(d => d.hasQuickFix)), false)
  await page.evaluate(() => first.setCapabilities({ inlineDiagnostics: true, quickFixes: true }))
  await page.locator('#a .cm-lintRange').first().waitFor()
  assert.equal(await page.evaluate(() => first.getDiagnostics().some(d => d.hasQuickFix)), true)
  await page.evaluate(() => first.setState(savedState))
  assert.equal(await theme('a'), 'light')
  assert.equal(await page.locator('#a .cm-lineNumbers').count(), 0)
  await page.evaluate(() => {
    first.focus()
    first.view.dispatch({ selection: { anchor: 6 } })
  })
  await page.keyboard.type('(')
  assert.equal(await page.evaluate(() => first.getValue()), doc.replace('1', '(1'))
  await page.evaluate(() => {
    first.setCapabilities(Object.fromEntries(Object.keys(first.getCapabilities()).map(name => [name, true])))
    first.setTheme('dark')
    first.undo()
  })
  await page.waitForFunction(() => first.getBreadcrumbs().length && document.querySelector('#a .nd-strong'))
  assert.equal(await page.evaluate(() => first.getValue()), doc)
  assert.equal(await page.locator('#a .cm-lineNumbers').count(), 1)
  await page.emulateMedia({ colorScheme: 'light' })
  assert.equal(await theme('a'), 'dark')
}

async function studioSettings(page) {
  await page.locator('#settings').click()
  await page.locator('#theme').selectOption('dark')
  await page.setViewportSize({ width: 360, height: 680 })
  assert.equal(await page.locator('#preferences').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.locator('input[name="lineNumbers"]').uncheck()
  await page.locator('input[name="formatting"]').uncheck()
  await page.locator('#done').click()
  await page.locator('.filename').first().click()
  await page.locator('.filename').last().click()
  for (const reload of [false, true]) {
    if (reload) {
      await page.reload()
      await page.waitForFunction(() => !document.body.inert && document.title === 'draft.aeon · AEON Studio')
    }
    assert.equal(await page.locator('#editor .cm-lineNumbers').count(), 0)
    assert.equal(await page.locator('#format').isVisible(), false)
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    assert.equal(await page.locator('.aeon-editor').getAttribute('data-aeon-theme'), 'dark')
    assert.equal(await page.locator('.cm-content').innerText(), 'foo = 123')
  }
  await page.locator('#settings').click()
  await page.locator('#defaults').click()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#editor .cm-lineNumbers').count(), 1)
  assert.equal(await page.locator('#format').isVisible(), true)
  assert.equal(await page.locator('.aeon-editor').getAttribute('data-aeon-theme'), 'light')
}
