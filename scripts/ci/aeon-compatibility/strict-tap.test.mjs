import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('strict TAP accepts a passing run and rejects a skipped suite', async context => {
  const reporter = new URL('./strict-tap.mjs', import.meta.url).href;
  const directory = await mkdtemp(join(tmpdir(), 'tooling-strict-tap-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = join(directory, 'input.test.mjs');
  const passing = `
    import { describe, test } from 'node:test';
    test('passing case', () => {});
  `;
  const skippedSuite = `
    describe('unavailable suite', { skip: 'provider unavailable' }, () => {
      test('nested case', () => {});
    });
  `;
  // Start a separate test runner with one reporter.
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.NODE_TEST_CONTEXT;

  function run() {
    const result = spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, fixture], {
      encoding: 'utf8',
      env,
      timeout: 10_000,
    });
    assert.ifError(result.error);
    return result;
  }

  await writeFile(fixture, passing);
  let result = run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /ok 1 - passing case/u, result.stderr);
  await writeFile(fixture, passing + skippedSuite);
  result = run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /# SKIP provider unavailable/u, result.stderr);
});
